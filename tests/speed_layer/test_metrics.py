import json

import pytest

from speed_layer.ingest import parse_trades
from speed_layer.metrics import to_kafka_records, window_metrics

from .factories import envelope, trade_payload

MINUTE_MS = 1797387180000  # mốc đầu phút UTC


def _trades(spark, payloads):
    raw = spark.createDataFrame([(envelope(p),) for p in payloads], "value string")
    return parse_trades(raw)


def test_tumbling_1m_metrics(spark):
    trades = _trades(spark, [
        trade_payload(trade_id=1, price="100", qty="1", time_ms=MINUTE_MS + 1000, buyer_is_maker=False),
        trade_payload(trade_id=2, price="110", qty="1", time_ms=MINUTE_MS + 2000, buyer_is_maker=True),
        trade_payload(trade_id=3, price="90", qty="2", time_ms=MINUTE_MS + 3000, buyer_is_maker=False),
        trade_payload(trade_id=4, price="105", qty="1", time_ms=MINUTE_MS + 4000, buyer_is_maker=True),
    ])

    rows = window_metrics(trades, "1 minute", None, "1m").collect()

    assert len(rows) == 1
    row = rows[0]
    assert row.id == f"BTCUSDT|1m|{MINUTE_MS}"
    assert row.window == "1m"
    assert (row.open, row.high, row.low, row.close) == (100, 110, 90, 105)
    assert row.base_volume == 5
    assert row.quote_volume == 495
    assert row.vwap == pytest.approx(99.0)
    assert row.trade_count == 4
    assert row.taker_buy_base_volume == 3
    # Tỷ lệ mua chủ động theo giá trị USDT (đặc tả 8.2): (100*1 + 90*2) / 495.
    assert row.taker_buy_quote_volume == 280
    assert row.taker_buy_ratio == pytest.approx(280 / 495)


def test_open_close_follow_trade_id_not_arrival_order(spark):
    trades = _trades(spark, [
        trade_payload(trade_id=9, price="120", time_ms=MINUTE_MS + 5000),
        trade_payload(trade_id=8, price="80", time_ms=MINUTE_MS + 4000),
    ])

    row = window_metrics(trades, "1 minute", None, "1m").collect()[0]

    assert (row.open, row.close) == (80, 120)


def test_sliding_5m_assigns_trade_to_5_windows(spark):
    trades = _trades(spark, [trade_payload(time_ms=MINUTE_MS + 1000)])

    rows = window_metrics(trades, "5 minutes", "1 minute", "5m").collect()

    assert len(rows) == 5
    assert {r.window for r in rows} == {"5m"}
    assert len({r.id for r in rows}) == 5


def test_kafka_record_shape(spark):
    trades = _trades(spark, [trade_payload(time_ms=MINUTE_MS + 1000)])

    record = to_kafka_records(window_metrics(trades, "1 minute", None, "1m")).collect()[0]
    value = json.loads(record.value)

    assert record.key == "BTCUSDT"
    assert value["id"] == f"BTCUSDT|1m|{MINUTE_MS}"
    assert value["window_start"].startswith("2026-12-16T02:13:00")
    assert "computed_at" in value
