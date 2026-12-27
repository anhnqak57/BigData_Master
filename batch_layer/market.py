"""Quan hệ đồng thời giữa các cặp USDT trong cùng cửa sổ UTC."""

from pyspark.ml.fpm import FPGrowth
from pyspark.sql import Window, functions as F
from pyspark.sql.functions import col as c

STEP = 300_000
DAY = 86_400_000


def baskets(spikes, start, end):
    """Một giỏ cho mỗi 5 phút, kể cả khi rỗng để support dùng toàn bộ thời gian quan sát."""
    grid = spikes.sparkSession.range(start, end, STEP).withColumnRenamed("id", "bucket")
    grouped = (spikes.where((c("open_time_ms") >= start) & (c("open_time_ms") < end))
               .groupBy((c("open_time_ms") - c("open_time_ms") % STEP).alias("bucket"))
               .agg(F.sort_array(F.collect_set("symbol")).alias("items")))
    return grid.join(grouped, "bucket", "left").select("bucket", F.coalesce("items", F.array()).alias("items"))


def patterns(spikes, start, end, support=.003, confidence=.1):
    """Khai phá tập phổ biến và luật cùng thời điểm. Các ID chuỗi tránh unique index đa trị trong Mongo."""
    if not 0 < support <= 1 or not 0 <= confidence <= 1:
        raise ValueError("Ngưỡng support hoặc confidence không hợp lệ")
    total = (end - start) // STEP
    transactions = baskets(spikes, start, end).cache()
    try:
        model = FPGrowth(itemsCol="items", minSupport=support, minConfidence=confidence).fit(transactions)
        groups = model.freqItemsets.select(F.sort_array("items").alias("items"), "freq")
        groups = groups.withColumns({
            "itemset_id": F.concat_ws(",", "items"),
            "support": c("freq") / total,
            "windows": F.lit(total),
        })
        rules = (model.associationRules
                 .withColumn("antecedent", F.sort_array("antecedent"))
                 .withColumns({
                     "rule_id": F.concat_ws("->", F.concat_ws(",", "antecedent"),
                                            F.concat_ws(",", "consequent")),
                     "windows": F.lit(total),
                     "freq": F.round(c("support") * total).cast("long"),
                 }))
        return groups, rules
    finally:
        transactions.unpersist()


def correlations(bars, end):
    """Pearson trên lợi suất đóng-đóng 5 phút, chỉ ghép phút trùng và có nến ngay trước."""
    order = Window.partitionBy("symbol").orderBy("open_time_ms")
    series = (bars.where(c("open_time_ms") < end)
              .select("symbol", "open_time_ms",
                      (c("close") / F.lag("close").over(order) - 1).alias("r"),
                      (c("open_time_ms") - F.lag("open_time_ms").over(order)).alias("step"))
              .where(c("step") == STEP))
    pairs = (series.alias("a").join(series.alias("b"), "open_time_ms")
             .where(c("a.symbol") < c("b.symbol"))
             .select(c("a.symbol").alias("symbol_a"), c("b.symbol").alias("symbol_b"),
                     c("a.r").alias("x"), c("b.r").alias("y"), "open_time_ms"))
    windows = F.array(F.lit("full"), F.when(c("open_time_ms") >= end - 30*DAY, "30d"),
                      F.when(c("open_time_ms") >= end - 7*DAY, "7d"))
    stats = (pairs.withColumn("period", F.explode(windows)).where(c("period").isNotNull())
             .groupBy("symbol_a", "symbol_b", "period")
             .agg(F.count("*").alias("samples"), F.min("open_time_ms").alias("first_ms"),
                  F.max("open_time_ms").alias("last_ms"), F.stddev_pop("x").alias("sx"),
                  F.stddev_pop("y").alias("sy"), F.corr("x", "y").alias("rho")))
    return (stats.withColumn("pearson", F.when((c("sx") > 0) & (c("sy") > 0), c("rho")))
            .drop("sx", "sy", "rho").withColumn("interval", F.lit("5m")))
