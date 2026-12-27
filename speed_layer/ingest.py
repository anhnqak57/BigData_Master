"""Đọc message giao dịch từ Kafka, lọc bản ghi lỗi và chuẩn hóa schema."""

from pyspark.sql import DataFrame
from pyspark.sql import functions as F
from pyspark.sql.types import BooleanType, LongType, StringType, StructField, StructType

# Envelope có payload Binance trong payload_json (producer WebSocket); các trường khác không dùng.
ENVELOPE_SCHEMA = StructType([StructField("payload_json", StringType())])
# Bản ghi của crawler/binance_crawler.py (REST /api/v3/trades): {"type":"trade","symbol":..,"data":{...}}.
CRAWLER_SCHEMA = StructType([
    StructField("type", StringType()),
    StructField("symbol", StringType()),
    StructField("data", StructType([
        StructField("trade_id", LongType()),
        StructField("trade_time_ms", LongType()),
        StructField("price", StringType()),
        StructField("quantity", StringType()),
        StructField("buyer_is_maker", BooleanType()),
    ])),
])

# Payload gốc của Binance trade stream. p và q là chuỗi số để giữ nguyên độ chính xác.
TRADE_SCHEMA = StructType([
    StructField("e", StringType()),
    StructField("s", StringType()),
    StructField("t", LongType()),
    StructField("p", StringType()),
    StructField("q", StringType()),
    StructField("T", LongType()),
    StructField("m", BooleanType()),
])
_RENAMED_TRADE_TYPE = ("struct<event_type:string,symbol:string,trade_id:bigint,price:string,"
                       "quantity:string,trade_time_ms:bigint,buyer_is_maker:boolean>")

# Khoảng thời gian khớp lệnh hợp lệ (mili giây UTC). T ngoài khoảng này thường là micro/nano giây
# hoặc dữ liệu hỏng: nếu nhận vào, watermark bị đẩy tới tương lai xa và mọi giao dịch sau đó bị
# bỏ như dữ liệu muộn; watermark lưu trong checkpoint nên lỗi không tự hết.
_MIN_TRADE_TIME_MS = 1_483_228_800_000  # 2017-01-01, trước khi Binance hoạt động
_MAX_TRADE_TIME_MS = 4_102_444_800_000  # 2100-01-01
# Giao dịch không được đi trước thời điểm Kafka nhận message quá mức này.
_MAX_AHEAD_OF_KAFKA = "5 minutes"
_INF = float("inf")

TRADE_COLUMNS = ("symbol", "trade_id", "price", "quantity", "quote_quantity",
                 "buyer_is_maker", "trade_time")


def parse_trades(raw: DataFrame) -> DataFrame:
    """Chuyển message Kafka thành bảng giao dịch đã chuẩn hóa.

    raw cần cột value (binary hoặc string). Message có thể là payload Binance thô, envelope có
    payload Binance trong payload_json, hoặc bản ghi của crawler/binance_crawler.py (CRAWLER_SCHEMA).
    Bản ghi không parse được, không phải trade, thiếu trường, có giá/khối lượng không dương
    hoặc không hữu hạn (NaN, Infinity), hoặc có thời điểm khớp ngoài khoảng hợp lệ bị loại bỏ
    thay vì làm dừng query. Nếu raw có cột timestamp của Kafka, giao dịch có thời điểm khớp
    đi trước timestamp đó hơn 5 phút cũng bị loại.

    Trả về các cột: symbol, trade_id, price, quantity, quote_quantity (double),
    buyer_is_maker, trade_time (timestamp UTC, thời điểm khớp lệnh).
    """
    text = F.col("value").cast("string")
    payload_text = F.coalesce(F.from_json(text, ENVELOPE_SCHEMA).getField("payload_json"), text)
    # Binance có cả "t" (mã giao dịch) và "T" (thời điểm khớp); Spark mặc định không phân biệt
    # hoa thường nên truy cập theo tên bị lỗi AMBIGUOUS_REFERENCE. Cast struct đổi tên theo vị trí.
    trade = F.from_json(payload_text, TRADE_SCHEMA).cast(_RENAMED_TRADE_TYPE)
    crawler = F.from_json(text, CRAWLER_SCHEMA)

    def field(name):  # payload Binance trước, bản ghi crawler sau; mỗi message chỉ khớp một dạng
        return F.coalesce(F.col(f"tr.{name}"), F.col(f"cr.{name}" if name == "symbol" else f"cr.data.{name}"))

    kafka_time = [F.col("timestamp").alias("kafka_time")] if "timestamp" in raw.columns else []
    parsed = raw.select(trade.alias("tr"), crawler.alias("cr"), *kafka_time).select(
        F.upper(F.trim(field("symbol"))).alias("symbol"),
        field("trade_id").alias("trade_id"),
        # try_cast: ở chế độ ANSI mặc định của Spark 4, cast chuỗi hỏng sẽ ném lỗi và dừng query.
        field("price").try_cast("double").alias("price"),
        field("quantity").try_cast("double").alias("quantity"),
        field("buyer_is_maker").alias("buyer_is_maker"),
        # Kiểm tra khoảng trước khi đổi kiểu: T quá lớn làm timestamp_millis ném DATETIME_OVERFLOW.
        F.when(field("trade_time_ms").between(_MIN_TRADE_TIME_MS, _MAX_TRADE_TIME_MS),
               F.timestamp_millis(field("trade_time_ms"))).alias("trade_time"),
        F.coalesce(F.col("tr.event_type"), F.col("cr.type")).alias("event_type"),
        *(["kafka_time"] if kafka_time else []),
    )
    valid = (
        F.col("symbol").isNotNull() & (F.col("symbol") != "")
        & F.col("trade_id").isNotNull()
        & F.col("trade_time").isNotNull()
        & F.col("buyer_is_maker").isNotNull()
        # Spark coi NaN lớn hơn mọi số, nên "NaN" vẫn qua được điều kiện > 0 nếu không loại riêng.
        & _positive_finite("price") & _positive_finite("quantity")
        & (F.col("event_type").isNull() | (F.col("event_type") == "trade"))
    )
    if "timestamp" in raw.columns:
        valid = valid & (F.col("trade_time")
                         <= F.col("kafka_time") + F.expr(f"INTERVAL {_MAX_AHEAD_OF_KAFKA}"))
    return (
        parsed.where(valid)
        .withColumn("quote_quantity", F.col("price") * F.col("quantity"))
        .where(_positive_finite("quote_quantity"))
        .select(*TRADE_COLUMNS)
    )


def _positive_finite(name):
    column = F.col(name)
    return column.isNotNull() & ~F.isnan(column) & (column > 0) & (column < F.lit(_INF))


def deduplicate(trades: DataFrame, watermark_delay: str) -> DataFrame:
    """Gắn watermark theo trade_time và bỏ giao dịch trùng (symbol, trade_id).

    Mã giao dịch Binance là duy nhất trong một cặp, nên bản gửi lại của producer
    có cùng khóa này. Bản trùng đến muộn hơn watermark không còn được nhận diện.
    """
    return (
        trades.withWatermark("trade_time", watermark_delay)
        .dropDuplicatesWithinWatermark(["symbol", "trade_id"])
    )
