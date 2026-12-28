"""Chỉ số nến và sự kiện lịch sử theo mục 5.1 và 8.2 của đặc tả."""

from pyspark.sql import Window, functions as F
from pyspark.sql.functions import col as c


def order():
    return Window.partitionBy("symbol").orderBy("open_time_ms")


def features(bars):
    """Cửa sổ loại nến hiện tại. Khi không có giao dịch, giữ nến nhưng để trống tỷ lệ."""
    history = order().rowsBetween(-60, -1)
    previous = F.lag("close").over(order())
    frame = bars.withColumns({
        "hour_of_day": F.hour(F.timestamp_millis("open_time_ms")),
        "return_pct": (c("close") - previous) * 100 / previous,
        "log_quote_volume": F.when(c("quote_volume") > 0, F.log("quote_volume")),
        "avg_trade_size": F.try_divide("quote_volume", "trade_count"),
        "taker_buy_ratio": F.try_divide("taker_buy_quote_volume", "quote_volume"),
        "history_bars": F.count("*").over(history),
    })
    columns = {}
    for key in ("quote_volume", "return_pct"):
        for i in range(1, 6):
            columns[f"{key}_lag_{i}"] = F.lag(key, i).over(order())
    ready = c("history_bars") >= 20
    for source, dest in [("log_quote_volume", "volume_z"), ("return_pct", "return_z")]:
        std = F.stddev_pop(source).over(history)
        columns[dest] = F.when(ready & (std >= 1e-12), (c(source) - F.avg(source).over(history)) / std)
    for source, dest in [("quote_volume", "volume_ratio"), ("trade_count", "trade_count_ratio"),
                         ("avg_trade_size", "avg_trade_size_ratio")]:
        columns[dest] = F.when(ready, F.try_divide(source, F.avg(source).over(history)))
    return frame.withColumns(columns)


def cooldown(rows):
    """Đầu vào đã sắp theo cặp và thời gian. Chỉ sự kiện được phát mới bắt đầu cooldown."""
    last = {}
    for row in rows:
        if row.open_time_ms >= last.get(row.symbol, -300000) + 300000:
            last[row.symbol] = row.open_time_ms
            yield row


def events(frame):
    # Tính trên toàn bộ nến trước khi lọc, nếu chưa đủ tương lai thì giữ NULL.
    returns = {f"fwd_return_{n}m": (F.lead("close", n).over(order()) / c("close") - 1) * 100
               for n in (5, 15, 60)}
    spikes = (frame.withColumns(returns).where(c("volume_z") >= 3)
              .withColumns({
                  "type": F.lit("VOLUME_SPIKE"),
                  "severity": F.when(c("volume_z") >= 6, "high").otherwise("medium"),
                  "direction": F.when((c("taker_buy_ratio") >= .6) & (c("return_pct") > 0), "buy")
                                .when((c("taker_buy_ratio") <= .4) & (c("return_pct") < 0), "sell")
                                .otherwise("mixed"),
                  "kind": F.when(c("avg_trade_size_ratio") >= c("trade_count_ratio"), "large_orders")
                           .otherwise("crowd"),
              }).repartition("symbol").sortWithinPartitions("symbol", "open_time_ms"))
    return frame.sparkSession.createDataFrame(spikes.rdd.mapPartitions(cooldown), spikes.schema)


def baseline(frame):
    return frame.groupBy("symbol", "hour_of_day").agg(
        F.percentile("quote_volume", .5).alias("median"),
        F.percentile("quote_volume", .95).alias("p95"))
