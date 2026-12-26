import json

from pyspark.sql import functions as F

from speed_layer.ingest import deduplicate, parse_trades

from .factories import envelope, trade_payload


def _raw(spark, values):
    return spark.createDataFrame([(v,) for v in values], "value string")


def test_parse_envelope_trade(spark):
    payload = trade_payload(price="100.5", qty="2", time_ms=1797387180123, buyer_is_maker=True,
                            trade_id=7)
    parsed = parse_trades(_raw(spark, [envelope(payload)]))
    rows = parsed.withColumn("trade_time_ms", F.unix_millis("trade_time")).collect()

    assert len(rows) == 1
    row = rows[0]
    assert row.symbol == "BTCUSDT"
    assert row.trade_id == 7
    assert row.price == 100.5
    assert row.quantity == 2.0
    assert row.quote_quantity == 201.0
    assert row.buyer_is_maker is True
    assert row.trade_time_ms == 1797387180123


def test_parse_raw_binance_trade(spark):
    rows = parse_trades(_raw(spark, [json.dumps(trade_payload(symbol="ethusdt"))])).collect()

    assert [(r.symbol, r.trade_id) for r in rows] == [("ETHUSDT", 1)]


def test_parse_crawler_record(spark):
    # Bản ghi của crawler/binance_crawler.py (REST /api/v3/trades), khi crawl layer đẩy thẳng lên Kafka.
    record = {"source": "binance_spot", "type": "trade", "symbol": "ETHUSDT", "fetched_at_ms": 1797387190000,
              "data": {"trade_id": 99, "trade_time_ms": 1797387180123, "price": "1400.50", "quantity": "2",
                       "quote_quantity": "2801.00", "buyer_is_maker": False}}
    kline = {**record, "type": "kline", "data": {"open_time_ms": 1797387180000, "open": "1400"}}

    rows = parse_trades(_raw(spark, [json.dumps(record), json.dumps(kline)])).collect()

    assert len(rows) == 1
    row = rows[0]
    assert (row.symbol, row.trade_id, row.price, row.quantity, row.buyer_is_maker) == ("ETHUSDT", 99, 1400.5, 2.0, False)
    assert row.quote_quantity == 2801.0


def test_parse_accepts_binary_value(spark):
    raw = spark.createDataFrame([(bytearray(envelope(trade_payload()), "utf-8"),)], "value binary")

    assert parse_trades(raw).count() == 1


def test_parse_drops_invalid_records(spark):
    missing_price = trade_payload()
    del missing_price["p"]
    values = [
        "not json",
        envelope(missing_price),
        envelope(trade_payload(price="-1")),
        envelope(trade_payload(qty="0")),
        envelope(trade_payload(price="abc")),
        envelope({**trade_payload(), "e": "kline"}),
        json.dumps({"payload_json": "{broken"}),
        "",
    ]
    for field in ("s", "t", "T", "m"):
        payload = trade_payload()
        del payload[field]
        values.append(envelope(payload))

    assert parse_trades(_raw(spark, values)).count() == 0


def test_parse_drops_non_finite_numbers(spark):
    values = [envelope(trade_payload(price="NaN")), envelope(trade_payload(qty="NaN")),
              envelope(trade_payload(price="Infinity")), envelope(trade_payload(qty="1e400")),
              envelope(trade_payload(price="1e200", qty="1e200"))]

    assert parse_trades(_raw(spark, values)).count() == 0


def test_parse_drops_out_of_range_trade_time_without_crashing(spark):
    # T tính bằng micro/nano giây hoặc hỏng sẽ đẩy watermark đi xa và làm mọi dữ liệu sau đó bị bỏ;
    # T quá lớn còn làm timestamp_millis ném DATETIME_OVERFLOW và dừng query.
    values = [envelope(trade_payload(time_ms=1797387180000 * 1000)),
              envelope(trade_payload(time_ms=1797387180000 * 1_000_000)),
              envelope(trade_payload(time_ms=-5)),
              envelope(trade_payload(time_ms=1_000))]

    assert parse_trades(_raw(spark, values)).count() == 0


def test_parse_drops_trade_far_ahead_of_kafka_timestamp(spark):
    raw = spark.createDataFrame(
        [(envelope(trade_payload(trade_id=1, time_ms=1797387180000)), 1797387180000),
         (envelope(trade_payload(trade_id=2, time_ms=1797387180000 + 3_600_000)), 1797387180000)],
        "value string, ts long",
    ).select("value", F.timestamp_millis("ts").alias("timestamp"))

    assert [r.trade_id for r in parse_trades(raw).collect()] == [1]


def test_dedup_drops_duplicate_trade(spark, tmp_path):
    # dropDuplicatesWithinWatermark chỉ chạy trên luồng streaming, nên đọc file bằng readStream.
    source = tmp_path / "in"
    source.mkdir()
    values = [envelope(trade_payload(trade_id=1)), envelope(trade_payload(trade_id=1)),
              envelope(trade_payload(trade_id=2)),
              envelope(trade_payload(symbol="ETHUSDT", trade_id=1))]
    (source / "part-0.txt").write_text("\n".join(values) + "\n")

    stream = spark.readStream.format("text").load(str(source))
    query = (deduplicate(parse_trades(stream), "10 seconds").writeStream
             .format("memory").queryName("dedup_test")
             .option("checkpointLocation", str(tmp_path / "chk"))
             .trigger(availableNow=True).start())
    query.awaitTermination(120)

    rows = spark.table("dedup_test").collect()
    assert sorted((r.symbol, r.trade_id) for r in rows) == [
        ("BTCUSDT", 1), ("BTCUSDT", 2), ("ETHUSDT", 1)]
