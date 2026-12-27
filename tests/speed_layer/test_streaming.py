"""Chạy các query của speed layer trên luồng streaming thật (nguồn file thay cho Kafka).

Kiểm tra những hành vi chỉ có ở streaming: watermark quyết định khi nào nến và lệnh
được phát, khử trùng lặp giữa các micro-batch, nhiều phép có trạng thái trong một query.
"""

from dataclasses import replace

from speed_layer.alerts import CooldownGate
from speed_layer.anomaly import RedisBarHistory
from speed_layer.config import Settings
from speed_layer.ingest import deduplicate, parse_trades
from speed_layer.job import BarsProcessor, WhalesProcessor, whale_orders
from speed_layer.metrics import window_metrics

from .factories import envelope, minute_trades, trade_payload

START = 1797387180000
MINUTE_MS = 60_000


class ListSink:
    def __init__(self):
        self.alerts = []

    def __call__(self, spark, alerts):
        self.alerts.extend(alerts)


def _write(directory, name, payloads):
    (directory / name).write_text("\n".join(envelope(p) for p in payloads) + "\n")


def test_streaming_pipeline_end_to_end(spark, redis_client, tmp_path):
    settings = replace(Settings(), whale_default_quote=10_000.0)
    source = tmp_path / "in"
    source.mkdir()

    first = minute_trades(24, spike_minute=22)
    # Một lệnh bán chủ động 12 000 quote khớp thành 3 lần cùng mili giây.
    sweep = [trade_payload(trade_id=10_000 + i, price="100", qty="40", buyer_is_maker=True,
                           time_ms=START + 5 * MINUTE_MS + 10_000) for i in range(3)]
    _write(source, "part-1.txt", first + sweep)

    def trades():
        stream = spark.readStream.format("text").option("maxFilesPerTrigger", 1).load(str(source))
        return deduplicate(parse_trades(stream), settings.watermark_delay)

    sink = ListSink()
    gate = CooldownGate(redis_client, settings.alert_cooldown_seconds)
    history = RedisBarHistory(redis_client, settings.spike_history_bars)
    queries = [
        window_metrics(trades(), "1 minute", None, "1m").writeStream.format("memory")
        .queryName("stream_metrics_1m").outputMode("update")
        .option("checkpointLocation", str(tmp_path / "chk-metrics")).start(),
        window_metrics(trades(), "1 minute", None, "1m").writeStream
        .foreachBatch(BarsProcessor(settings, history, gate, None, sink)).outputMode("append")
        .option("checkpointLocation", str(tmp_path / "chk-bars")).start(),
        whale_orders(trades(), settings).writeStream
        .foreachBatch(WhalesProcessor(settings, gate, sink)).outputMode("append")
        .option("checkpointLocation", str(tmp_path / "chk-whales")).start(),
    ]
    try:
        for query in queries:
            query.processAllAvailable()

        # Batch sau: gửi lại giao dịch cuối của phút 23 (vẫn trong watermark) và đẩy thời gian
        # sự kiện tới phút 30 để các nến tới phút 23 được chốt.
        _write(source, "part-2.txt", [first[-1],
                                      trade_payload(trade_id=99_999, time_ms=START + 30 * MINUTE_MS)])
        for _ in range(2):  # lần sau chạy micro-batch không dữ liệu để watermark mới có hiệu lực
            for query in queries:
                query.processAllAvailable()
    finally:
        for query in queries:
            query.stop()

    for query in queries:
        assert query.exception() is None
    assert sorted(a["alert_id"] for a in sink.alerts) == [
        f"VOLUME_SPIKE|BTCUSDT|{START + 22 * MINUTE_MS}",
        "WHALE|BTCUSDT|10000",
    ]
    whale = next(a for a in sink.alerts if a["alert_type"] == "WHALE")
    assert whale["metrics"]["fills"] == 3 and whale["direction"] == "sell"
    spike = next(a for a in sink.alerts if a["alert_type"] == "VOLUME_SPIKE")
    # Phút đột biến vẫn 3 lệnh nhưng khối lượng gấp ~40 lần: do lệnh to hơn, không phải đám đông.
    assert spike["kind"] == "large_orders" and spike["metrics"]["volume_ratio"] > 10
    assert history.recent("BTCUSDT", START + 30 * MINUTE_MS)[-1].window_start_ms == START + 23 * MINUTE_MS

    minute_23 = spark.sql(
        f"SELECT trade_count FROM stream_metrics_1m WHERE id = 'BTCUSDT|1m|{START + 23 * MINUTE_MS}'"
    ).collect()
    # Bản ghi gửi lại ở batch sau không được đếm thêm.
    assert minute_23 and max(r.trade_count for r in minute_23) == 3
