from dataclasses import replace

import pytest

from speed_layer.alerts import CooldownGate
from speed_layer.anomaly import RedisBarHistory
from speed_layer.config import Settings
from speed_layer.ingest import parse_trades
from speed_layer.job import BarsProcessor, WhalesProcessor, whale_orders
from speed_layer.metrics import window_metrics

from .factories import envelope, minute_trades as _minute_trades, trade_payload

MINUTE_MS = 60_000
START = 1797387180000


class ListSink:
    def __init__(self):
        self.alerts = []

    def __call__(self, spark, alerts):
        self.alerts.extend(alerts)


def _trades(spark, payloads):
    raw = spark.createDataFrame([(envelope(p),) for p in payloads], "value string")
    return parse_trades(raw)


def test_bars_processor_emits_spike_after_history(spark, redis_client):
    settings = Settings()
    bars = window_metrics(_trades(spark, _minute_trades(22, spike_minute=21)), "1 minute", None, "1m")
    sink = ListSink()
    processor = BarsProcessor(settings, RedisBarHistory(redis_client, settings.spike_history_bars),
                              CooldownGate(redis_client, settings.alert_cooldown_seconds), None, sink)

    processor(bars, 0)
    first = [a["alert_id"] for a in sink.alerts]
    processor(bars, 0)  # Spark chạy lại cùng batch

    assert first == [f"VOLUME_SPIKE|BTCUSDT|{START + 21 * MINUTE_MS}"]
    assert [a["alert_id"] for a in sink.alerts] == first * 2
    assert len(RedisBarHistory(redis_client, 60).recent("BTCUSDT", START + 30 * MINUTE_MS)) == 22


class BrokenScorer:
    def score(self, spark, records):
        raise RuntimeError("mô hình của batch layer không nạp được")


def test_bars_processor_keeps_rules_when_scorer_fails(spark, redis_client):
    settings = Settings()
    bars = window_metrics(_trades(spark, _minute_trades(22, spike_minute=21)), "1 minute", None, "1m")
    alerts, features = ListSink(), ListSink()
    processor = BarsProcessor(settings, RedisBarHistory(redis_client, settings.spike_history_bars),
                              CooldownGate(redis_client, settings.alert_cooldown_seconds), BrokenScorer(),
                              alerts, features)

    processor(bars, 0)  # không được ném lỗi: mô hình hỏng không làm dừng cảnh báo theo luật

    assert [a["alert_type"] for a in alerts.alerts] == ["VOLUME_SPIKE"]
    assert len(features.alerts) == 22 and all(r["anomaly_score"] is None for r in features.alerts)


def test_bars_processor_emits_features_for_every_closed_bar(spark, redis_client):
    settings = Settings()
    bars = window_metrics(_trades(spark, _minute_trades(22, spike_minute=21)), "1 minute", None, "1m")
    alerts, features = ListSink(), ListSink()
    processor = BarsProcessor(settings, RedisBarHistory(redis_client, settings.spike_history_bars),
                              CooldownGate(redis_client, settings.alert_cooldown_seconds), None, alerts,
                              features)

    processor(bars, 0)
    first = sorted(r["id"] for r in features.alerts)
    processor(bars, 0)  # Spark chạy lại cùng batch: cùng các id, serving layer ghi đè

    # Mỗi nến đã đóng một bản ghi, kể cả nến không có cảnh báo.
    assert first == [f"BTCUSDT|{START + m * MINUTE_MS}" for m in range(22)]
    assert sorted(r["id"] for r in features.alerts) == sorted(first * 2)
    by_minute = {(r["window_start_ms"] - START) // MINUTE_MS: r for r in features.alerts}
    # Chưa đủ lịch sử: để trống, không bịa số.
    assert by_minute[0]["volume_z"] is None and by_minute[0]["history_bars"] == 0
    spike = by_minute[21]
    assert spike["volume_z"] >= 3 and spike["volume_ratio"] > 10 and spike["history_bars"] == 21
    assert spike["trade_count"] == 3 and spike["high"] >= spike["close"] >= spike["low"]
    assert spike["base_volume"] == pytest.approx(150.0) and spike["taker_buy_quote_volume"] == pytest.approx(spike["quote_volume"])
    assert spike["window_start"] == alerts.alerts[0]["event_time"]
    # Chỗ cho mô hình (nhóm C) có sẵn trong hợp đồng, hiện để trống.
    for name in ("anomaly_score", "up_prob_15m", "volume_forecast", "volume_vs_forecast",
                 "price_forecast_15m"):
        assert spike[name] is None


def test_processors_record_ops_metrics(spark, redis_client):
    from speed_layer.ops import OpsMetrics

    settings = replace(Settings(), whale_default_quote=1000.0)
    metrics = OpsMetrics()
    bars = window_metrics(_trades(spark, _minute_trades(22, spike_minute=21)), "1 minute", None, "1m")
    BarsProcessor(settings, RedisBarHistory(redis_client, 60), CooldownGate(redis_client, 300), None,
                  ListSink(), metrics=metrics)(bars, 0)
    whales = whale_orders(_trades(spark, [trade_payload(trade_id=1, price="100", qty="20", time_ms=START)]),
                          settings)
    WhalesProcessor(settings, CooldownGate(redis_client, 300), ListSink(), metrics=metrics)(whales, 0)

    text = metrics.render()
    # Mốc mở của nến mới nhất theo cặp, Grafana tính tuổi bằng time() - giá trị - 60.
    assert f'speed_latest_bar_start_seconds{{symbol="BTCUSDT"}} {(START + 21 * MINUTE_MS) / 1000}' in text
    assert 'speed_alerts_total{alert_type="VOLUME_SPIKE"} 1' in text
    assert 'speed_alerts_total{alert_type="WHALE"} 1' in text
    assert 'speed_alert_latency_seconds_count{alert_type="VOLUME_SPIKE"} 1' in text
    assert 'speed_alert_latency_seconds_count{alert_type="WHALE"} 1' in text


def test_bars_processor_uses_history_from_previous_batches(spark, redis_client):
    settings = Settings()
    trades = _trades(spark, _minute_trades(22, spike_minute=21))
    bars = window_metrics(trades, "1 minute", None, "1m")
    cutoff = f"window_start < timestamp_millis({START + 21 * MINUTE_MS})"
    sink = ListSink()
    processor = BarsProcessor(settings, RedisBarHistory(redis_client, settings.spike_history_bars),
                              CooldownGate(redis_client, settings.alert_cooldown_seconds), None, sink)

    processor(bars.where(cutoff), 0)
    processor(bars.where(f"NOT ({cutoff})"), 1)

    assert [a["alert_type"] for a in sink.alerts] == ["VOLUME_SPIKE"]


class FailOnceSink(ListSink):
    """Giả lập ghi Kafka lỗi ở lần đầu, khiến Spark chạy lại batch."""

    def __init__(self):
        super().__init__()
        self.failed = False

    def __call__(self, spark, alerts):
        if not self.failed:
            self.failed = True
            raise RuntimeError("kafka write failed")
        super().__call__(spark, alerts)


def test_bars_replay_after_sink_failure_keeps_alert_when_history_full(spark, redis_client):
    settings = Settings()
    bars = window_metrics(_trades(spark, _minute_trades(120, spike_minute=65)), "1 minute", None, "1m")
    cutoff = f"window_start < timestamp_millis({START + 60 * MINUTE_MS})"
    history = RedisBarHistory(redis_client, settings.spike_history_bars)
    gate = CooldownGate(redis_client, settings.alert_cooldown_seconds)
    BarsProcessor(settings, history, gate, None, ListSink())(bars.where(cutoff), 0)

    sink = FailOnceSink()
    processor = BarsProcessor(settings, history, gate, None, sink)
    backlog = bars.where(f"NOT ({cutoff})")
    try:
        processor(backlog, 1)
    except RuntimeError:
        pass
    processor(backlog, 1)

    assert [a["alert_id"] for a in sink.alerts] == [f"VOLUME_SPIKE|BTCUSDT|{START + 65 * MINUTE_MS}"]
    assert all(a["metrics"]["history_bars"] == 60 for a in sink.alerts)


def test_bars_history_is_bounded(spark, redis_client):
    settings = replace(Settings(), spike_history_bars=20)
    bars = window_metrics(_trades(spark, _minute_trades(60, spike_minute=-1)), "1 minute", None, "1m")
    history = RedisBarHistory(redis_client, settings.spike_history_bars)
    processor = BarsProcessor(settings, history, CooldownGate(redis_client, 300), None, ListSink())

    for minute in range(0, 60, 10):
        processor(bars.where(f"window_start >= timestamp_millis({START + minute * MINUTE_MS}) AND "
                             f"window_start < timestamp_millis({START + (minute + 10) * MINUTE_MS})"),
                  minute)

    # Giữ tối đa spike_history_bars nến cần cho batch kế tiếp cộng các nến của batch vừa xử lý.
    assert redis_client.zcard("speed:bars:BTCUSDT") <= 20 + 10


def test_whales_processor_threshold_and_cooldown(spark, redis_client):
    settings = replace(Settings(), whale_default_quote=1000.0,
                       whale_thresholds={"ETHUSDT": 5000.0})
    trades = _trades(spark, [
        trade_payload(trade_id=1, price="100", qty="20", time_ms=START + 1000),
        trade_payload(trade_id=2, price="100", qty="30", time_ms=START + 5000, buyer_is_maker=True),
        trade_payload(trade_id=3, price="100", qty="15", time_ms=START + 9000),
        trade_payload(trade_id=4, price="100", qty="1", time_ms=START + 9500),
        trade_payload(symbol="ETHUSDT", trade_id=1, price="100", qty="20", time_ms=START + 1000),
        trade_payload(symbol="ETHUSDT", trade_id=2, price="100", qty="60", time_ms=START + 2000),
    ])
    sink = ListSink()
    processor = WhalesProcessor(settings, CooldownGate(redis_client, 300), sink)

    processor(whale_orders(trades, settings), 0)

    assert [(a["alert_id"], a["direction"]) for a in sink.alerts] == [
        ("WHALE|BTCUSDT|1", "buy"), ("WHALE|ETHUSDT|2", "buy")]
    assert sink.alerts[0]["metrics"]["quote_quantity"] == 2000.0
    assert sink.alerts[0]["metrics"]["fills"] == 1


def test_whale_orders_without_custom_thresholds(spark):
    settings = replace(Settings(), whale_default_quote=1000.0)
    trades = _trades(spark, [trade_payload(trade_id=1, price="100", qty="10", time_ms=START),
                             trade_payload(trade_id=2, price="100", qty="9.99", time_ms=START + 1)])

    assert [r.first_trade_id for r in whale_orders(trades, settings).collect()] == [1]


def test_whale_orders_group_fills_of_one_taker_order(spark, redis_client):
    # Binance tách một lệnh chủ động thành nhiều lần khớp cùng mili giây, cùng bên chủ động.
    settings = replace(Settings(), whale_default_quote=1000.0)
    trades = _trades(spark, [
        trade_payload(trade_id=11, price="100", qty="4", time_ms=START, buyer_is_maker=True),
        trade_payload(trade_id=12, price="99", qty="4", time_ms=START, buyer_is_maker=True),
        trade_payload(trade_id=13, price="98", qty="4", time_ms=START, buyer_is_maker=True),
        trade_payload(trade_id=14, price="100", qty="4", time_ms=START, buyer_is_maker=False),
        trade_payload(trade_id=15, price="98", qty="4", time_ms=START + 1, buyer_is_maker=True),
    ])
    sink = ListSink()

    WhalesProcessor(settings, CooldownGate(redis_client, 300), sink)(whale_orders(trades, settings), 0)

    assert len(sink.alerts) == 1
    alert = sink.alerts[0]
    assert (alert["alert_id"], alert["direction"]) == ("WHALE|BTCUSDT|11", "sell")
    assert alert["metrics"]["fills"] == 3
    assert alert["metrics"]["quote_quantity"] == 1188.0
    assert alert["metrics"]["vwap"] == 99.0
    assert (alert["metrics"]["first_price"], alert["metrics"]["last_price"]) == (100.0, 98.0)
