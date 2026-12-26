"""Tổng hợp chỉ số thị trường theo cửa sổ thời gian sự kiện."""

from pyspark.sql import DataFrame
from pyspark.sql import functions as F


def window_metrics(trades: DataFrame, window: str, slide: str | None, label: str) -> DataFrame:
    """Tính OHLC, khối lượng, VWAP và tỷ lệ mua chủ động cho từng (symbol, cửa sổ).

    window và slide theo cú pháp khoảng thời gian của Spark, ví dụ "5 minutes";
    slide = None là cửa sổ không chồng nhau. label ("1m", "5m") đi vào cột window và id.
    id = "{symbol}|{label}|{mốc bắt đầu cửa sổ, mili giây UTC}" để serving layer upsert.
    """
    bucket = F.window("trade_time", window, slide) if slide else F.window("trade_time", window)
    taker_buy_qty = F.when(~F.col("buyer_is_maker"), F.col("quantity")).otherwise(F.lit(0.0))
    taker_buy_quote = F.when(~F.col("buyer_is_maker"), F.col("quote_quantity")).otherwise(F.lit(0.0))

    aggregated = trades.groupBy(F.col("symbol"), bucket.alias("w")).agg(
        # trade_id tăng dần theo thứ tự khớp lệnh trong một cặp, ổn định hơn trade_time
        # khi nhiều giao dịch cùng mili giây.
        F.min_by("price", "trade_id").alias("open"),
        F.max("price").alias("high"),
        F.min("price").alias("low"),
        F.max_by("price", "trade_id").alias("close"),
        F.sum("quantity").alias("base_volume"),
        F.sum("quote_quantity").alias("quote_volume"),
        F.count(F.lit(1)).alias("trade_count"),
        # Binance: m = true nghĩa là bên mua đặt lệnh chờ, tức bên bán chủ động.
        F.sum(taker_buy_qty).alias("taker_buy_base_volume"),
        F.sum(taker_buy_quote).alias("taker_buy_quote_volume"),
    )
    return aggregated.select(
        F.concat_ws("|", "symbol", F.lit(label),
                    F.unix_millis(F.col("w.start")).cast("string")).alias("id"),
        "symbol",
        F.lit(label).alias("window"),
        F.col("w.start").alias("window_start"),
        F.col("w.end").alias("window_end"),
        "open", "high", "low", "close",
        "base_volume", "quote_volume", "trade_count",
        (F.col("quote_volume") / F.col("base_volume")).alias("vwap"),
        "taker_buy_base_volume", "taker_buy_quote_volume",
        # Theo giá trị USDT (đặc tả 8.2), không theo khối lượng gốc.
        (F.col("taker_buy_quote_volume") / F.col("quote_volume")).alias("taker_buy_ratio"),
    )


def to_kafka_records(df: DataFrame, key_col: str = "symbol") -> DataFrame:
    """Đóng gói mỗi dòng thành cặp key/value chuỗi cho Kafka sink; thêm computed_at."""
    with_time = df.withColumn("computed_at", F.current_timestamp())
    return with_time.select(
        F.col(key_col).cast("string").alias("key"),
        F.to_json(F.struct(*with_time.columns)).alias("value"),
    )
