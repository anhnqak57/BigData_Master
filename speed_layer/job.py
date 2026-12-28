"""Job Spark Structured Streaming của speed layer.

Bốn query chạy trong cùng SparkSession, mỗi query có checkpoint riêng:
- metrics_1m, metrics_5m: chỉ số theo cửa sổ, outputMode update, ghi thẳng Kafka.
- bars: nến 1 phút đã chốt (append) → bảng chỉ số của mỗi nến, phát hiện đột biến,
  mô hình (tùy chọn) → Kafka và Mongo (<STATE_PREFIX>_closed_bars, <STATE_PREFIX>_alerts).
- whales: lệnh chủ động (gộp các lần khớp) vượt ngưỡng giá trị → cảnh báo cá voi.
"""

import logging
from collections import defaultdict
from datetime import datetime, timezone
from itertools import chain

from pyspark.sql import DataFrame
from pyspark.sql import functions as F

from .alerts import CooldownGate, iso_from_ms, make_alert
from .anomaly import BarHistory, bar_stats, spike_alerts
from .ingest import deduplicate, parse_trades
from .metrics import to_kafka_records, window_metrics
from .ml import MODEL_FIELDS, ModelScorer
from .ops import OpsMetrics, record_alerts
from .sinks import fan_out, kafka_json_sink, mongo_upsert_sink

LOG = logging.getLogger("speed_layer")

# Đủ các trường của đối tượng "Nến 1 phút" ở đặc tả 4.2, để bản ghi nến đã chốt tự đứng được.
_BAR_COLUMNS = ("symbol", "open", "high", "low", "close", "base_volume", "quote_volume", "trade_count",
                "taker_buy_quote_volume", "taker_buy_ratio")


class BarsProcessor:
    """Xử lý một micro-batch nến 1 phút đã chốt (dùng trong foreachBatch).

    Với mỗi nến: tính bảng chỉ số (một bản ghi cho mọi nến, kể cả nến bình thường, ghi đè theo
    id = "{symbol}|{mốc mở nến}"), phát hiện đột biến và chấm điểm mô hình.
    Lịch sử nến lấy từ Mongo trước nến sớm nhất của batch và chỉ những nến cũ hơn phần
    lịch sử đó mới bị xóa, nên chạy lại cùng batch (ví dụ khi ghi Kafka lỗi) cho cùng kết quả.
    """

    def __init__(self, settings, history, gate, scorer, sink, bars_sink=None, metrics=None):
        self.settings = settings
        self.history = history
        self.gate = gate
        self.scorer = scorer
        self.sink = sink
        self.bars_sink = bars_sink
        self.metrics = metrics or OpsMetrics()

    def __call__(self, batch_df: DataFrame, batch_id: int):
        # Mỗi cặp chỉ có một nến mỗi phút nên lượng dữ liệu đưa về driver nhỏ.
        rows = batch_df.select(
            *_BAR_COLUMNS, F.unix_millis("window_start").alias("window_start_ms")
        ).collect()
        by_symbol = defaultdict(list)
        for row in rows:
            by_symbol[row.symbol].append(row.asDict())

        alerts, records = [], []
        for symbol, bars in by_symbol.items():
            bars.sort(key=lambda bar: bar["window_start_ms"])
            history = self.history.recent(symbol, bars[0]["window_start_ms"])
            # Nến cũ nhất mà batch này cần; lần chạy lại batch phải đọc được đúng các nến này.
            keep_from = None
            if len(history) >= self.settings.spike_history_bars:
                keep_from = history[0].window_start_ms
            for bar in bars:
                bar_alerts, features = spike_alerts(
                    bar, history[-self.settings.spike_history_bars:],
                    self.settings.spike_z_threshold, self.settings.spike_min_history,
                    self.settings.spike_buy_ratio, self.settings.spike_sell_ratio)
                alerts.extend(bar_alerts)
                records.append({
                    "id": f"{symbol}|{bar['window_start_ms']}",
                    **bar,
                    "window_start": iso_from_ms(bar["window_start_ms"]),
                    **features,
                    # Điểm mô hình (chương 9): scorer điền sau; chưa có mô hình thì để trống.
                    **{name: None for name in MODEL_FIELDS},
                    "computed_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
                })
                stats = bar_stats(bar, history)
                self.history.add(symbol, stats)
                history.append(stats)
            if keep_from is not None:
                self.history.trim_before(symbol, keep_from)
            self.metrics.set("speed_latest_bar_start_seconds", bars[-1]["window_start_ms"] / 1000, symbol=symbol)

        if self.scorer is not None:
            try:
                alerts.extend(self.scorer.score(batch_df.sparkSession, records))
            except Exception:  # noqa: BLE001
                # Mô hình hỏng là lỗi của batch layer; cảnh báo theo luật vẫn phải chạy (luật 5.4.5).
                # Trường mô hình giữ None, registry thử nạp lại ở lần kiểm tra kế tiếp.
                LOG.exception("bars batch %s: chấm điểm mô hình lỗi, bỏ qua điểm mô hình", batch_id)
        emitted = self.gate.filter(alerts)
        if self.bars_sink is not None:
            self.bars_sink(batch_df.sparkSession, records)
        self.sink(batch_df.sparkSession, emitted)
        record_alerts(self.metrics, emitted, event_end_offset_ms=60_000)  # sự kiện kết thúc khi nến đóng
        LOG.info("bars batch %s: %s nến, %s cảnh báo, phát %s", batch_id, len(rows), len(alerts),
                 len(emitted))


def whale_orders(trades: DataFrame, settings) -> DataFrame:
    """Gộp các lần khớp của cùng một lệnh chủ động và giữ lệnh có giá trị >= ngưỡng.

    Binance tách một lệnh chủ động lớn thành nhiều lần khớp nhỏ (mỗi lần với một lệnh chờ),
    cùng thời điểm khớp T và cùng bên chủ động. Trade stream không có mã lệnh, nên gộp theo
    (symbol, trade_time, buyer_is_maker). Đo trên dữ liệu thật: một lệnh bán 141 000 USDT
    gồm 147 lần khớp, không lần nào quá 30 000 USDT. Hai lệnh khác nhau cùng mili giây,
    cùng bên sẽ bị gộp làm một; chấp nhận vì hiếm và vẫn phản ánh áp lực mua/bán.

    Trả về cột: symbol, trade_time, buyer_is_maker, first_trade_id, fills, quantity,
    quote_quantity, first_price, last_price, threshold. Ở luồng streaming, mỗi lệnh được
    phát một lần khi watermark vượt qua trade_time.
    """
    threshold = F.lit(float(settings.whale_default_quote))
    if settings.whale_thresholds:
        mapping = F.create_map(*chain.from_iterable(
            (F.lit(symbol), F.lit(float(value))) for symbol, value in settings.whale_thresholds.items()))
        threshold = F.coalesce(mapping[F.col("symbol")], threshold)
    orders = trades.groupBy("symbol", "trade_time", "buyer_is_maker").agg(
        F.min("trade_id").alias("first_trade_id"),
        F.count(F.lit(1)).alias("fills"),
        F.sum("quantity").alias("quantity"),
        F.sum("quote_quantity").alias("quote_quantity"),
        F.min_by("price", "trade_id").alias("first_price"),
        F.max_by("price", "trade_id").alias("last_price"),
    )
    return orders.withColumn("threshold", threshold).where(F.col("quote_quantity") >= F.col("threshold"))


class WhalesProcessor:
    """Tạo cảnh báo cá voi từ một micro-batch lệnh lớn do whale_orders sinh ra."""

    def __init__(self, settings, gate, sink, metrics=None):
        self.settings = settings
        self.gate = gate
        self.sink = sink
        self.metrics = metrics or OpsMetrics()

    def __call__(self, batch_df: DataFrame, batch_id: int):
        rows = batch_df.select(
            "symbol", "first_trade_id", "fills", "quantity", "quote_quantity", "first_price",
            "last_price", "buyer_is_maker", "threshold",
            F.unix_millis("trade_time").alias("trade_time_ms"),
        ).collect()
        alerts = []
        for row in rows:
            # Binance: buyer_is_maker = true nghĩa là bên bán khớp chủ động.
            side = "sell" if row.buyer_is_maker else "buy"
            vwap = row.quote_quantity / row.quantity
            alerts.append(make_alert(
                "WHALE", row.symbol, row.trade_time_ms, row.first_trade_id,
                "high" if row.quote_quantity >= 5 * row.threshold else "medium", side,
                {"quote_quantity": row.quote_quantity, "quantity": row.quantity, "fills": row.fills,
                 "vwap": vwap, "first_price": row.first_price, "last_price": row.last_price,
                 "threshold": row.threshold},
                f"{row.symbol}: lệnh {'mua' if side == 'buy' else 'bán'} chủ động "
                f"{row.quote_quantity:,.0f} quote ({row.fills} lần khớp, giá TB {vwap:,.2f})",
            ))
        emitted = self.gate.filter(alerts)
        self.sink(batch_df.sparkSession, emitted)
        record_alerts(self.metrics, emitted)
        LOG.info("whales batch %s: %s lệnh lớn, phát %s", batch_id, len(rows), len(emitted))


def read_trades(spark, settings) -> DataFrame:
    """Luồng giao dịch đã chuẩn hóa, gắn watermark và khử trùng lặp từ topic đầu vào."""
    raw = (
        spark.readStream.format("kafka")
        .option("kafka.bootstrap.servers", settings.kafka_bootstrap)
        .option("subscribe", settings.input_topic)
        .option("startingOffsets", settings.starting_offsets)
        # Không dừng job khi Kafka đã xóa dữ liệu cũ theo retention; Spark ghi cảnh báo vào log.
        .option("failOnDataLoss", "false")
        .load()
    )
    return deduplicate(parse_trades(raw), settings.watermark_delay)


def build_queries(spark, settings, db, metrics=None):
    """Khởi động bốn streaming query và trả về danh sách query."""
    metrics = metrics or OpsMetrics()
    checkpoint = settings.checkpoint_dir.rstrip("/")
    prefix = settings.state_prefix
    sink = fan_out(
        kafka_json_sink(settings, settings.alerts_topic),
        mongo_upsert_sink(db[f"{prefix}_alerts"], "alert_id", [("symbol", 1), ("event_time_ms", -1)]))
    bars_sink = fan_out(
        kafka_json_sink(settings, settings.bars_topic),
        mongo_upsert_sink(db[f"{prefix}_closed_bars"], "id", [("symbol", 1), ("window_start_ms", -1)]))
    gate = CooldownGate(db, settings.alert_cooldown_seconds, settings.state_prefix)
    scorer = ModelScorer.load(settings.ml_model_dir, settings.ml_score_threshold, settings.ml_reload_seconds)
    trigger = {"processingTime": settings.trigger_interval}
    queries = []

    for label, window, slide in (("1m", "1 minute", None), ("5m", "5 minutes", "1 minute")):
        windowed = window_metrics(read_trades(spark, settings), window, slide, label)
        queries.append(
            to_kafka_records(windowed).writeStream.queryName(f"metrics_{label}")
            .format("kafka")
            .option("kafka.bootstrap.servers", settings.kafka_bootstrap)
            .option("topic", settings.metrics_topic)
            .option("checkpointLocation", f"{checkpoint}/metrics_{label}")
            .outputMode("update")
            .trigger(**trigger)
            .start()
        )

    bars = window_metrics(read_trades(spark, settings), "1 minute", None, "1m")
    queries.append(
        bars.writeStream.queryName("bars")
        .foreachBatch(BarsProcessor(
            settings,
            BarHistory(db, settings.spike_history_bars, settings.state_prefix),
            gate, scorer, sink, bars_sink, metrics))
        .option("checkpointLocation", f"{checkpoint}/bars")
        .outputMode("append")
        .trigger(**trigger)
        .start()
    )

    whales = whale_orders(read_trades(spark, settings), settings)
    queries.append(
        whales.writeStream.queryName("whales")
        .foreachBatch(WhalesProcessor(settings, gate, sink, metrics))
        .option("checkpointLocation", f"{checkpoint}/whales")
        .outputMode("append")
        .trigger(**trigger)
        .start()
    )
    return queries
