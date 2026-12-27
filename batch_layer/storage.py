"""Đọc file ngày trên HDFS và xuất các bảng phục vụ theo khóa nghiệp vụ."""

import os
from datetime import date, timedelta
from functools import partial

from pymongo import MongoClient
from pyspark.sql import functions as F

HDFS = "hdfs://namenode:9000/lambda"
KEY = ["symbol", "open_time_ms"]
VOLUMES = ["base_volume", "quote_volume", "taker_buy_base_volume", "taker_buy_quote_volume"]
PRICES = ["open", "high", "low", "close"]


def read_history(spark, symbols, end):
    start = spark.sql(f"SELECT add_months(date'{end}', -2)").first()[0]
    root = HDFS + "/raw/binance/spot/klines_1m/v1/" + "-".join(sorted(symbols))
    days = (end - start).days
    dates = [start + timedelta(days=i) for i in range(days)]
    paths = [f"{root}/dt={day}/klines_1m_{day}.jsonl.gz" for day in dates]
    schema = ("symbol STRING, open_time_ms LONG, close_time_ms LONG, trade_count LONG, "
              + ", ".join(f"{field} STRING" for field in PRICES + VOLUMES))
    bars = (spark.read.schema(schema).option("mode", "FAILFAST").json(paths)
            .withColumns({key: F.col(key).cast("double") for key in PRICES + VOLUMES}).cache())
    first = (start - date(1970, 1, 1)).days * 86400000
    expected = days * 1440
    valid = ((F.col("open_time_ms") % 60000 == 0)
             & (F.col("close_time_ms") == F.col("open_time_ms") + 59999)
             & (F.col("trade_count") >= 0)
             & (F.col("taker_buy_quote_volume") <= F.col("quote_volume")))
    for key in PRICES + VOLUMES:
        valid = valid & (F.col(key) < float("inf")) & (F.col(key) >= 0)
    valid = valid & (F.least(*PRICES) > 0)
    counts = bars.groupBy("symbol").agg(
        F.count("*").alias("rows"), F.countDistinct("open_time_ms").alias("unique_minutes"),
        F.min("open_time_ms").alias("start"), F.max("open_time_ms").alias("last"),
        F.count(F.when(valid, 1)).alias("valid"))
    checks = counts.collect()
    if set(row.symbol for row in checks) != set(symbols) or any(
        row.rows != expected or row.unique_minutes != expected or row.valid != expected
        or row.start != first or row.last != first + (expected - 1) * 60000 for row in checks
    ):
        raise ValueError(f"Dữ liệu thiếu, trùng hoặc sai miền giá trị: {checks}")
    print("HDFS", start, end, len(symbols) * expected)
    return bars


def insert_partition(rows, target):
    with MongoClient(os.environ["MONGO_URI"]) as client:
        collection = client.crypto[target]
        batch = []
        for row in rows:
            batch.append(row.asDict())
            if len(batch) == 2000:
                collection.insert_many(batch, ordered=False)
                batch.clear()
        if batch:
            collection.insert_many(batch, ordered=False)


def publish(frame, name, end, keys=KEY):
    """Chỉ đổi tên bảng Mongo khi đã ghi đủ và kiểm tra khóa duy nhất. Chạy một job tại một thời điểm."""
    path = f"{HDFS}/curated/{name}/as_of={end}"
    frame.write.mode("overwrite").parquet(path)
    data = frame.sparkSession.read.parquet(path)
    staging = "_batch_" + name
    with MongoClient(os.environ["MONGO_URI"]) as client:
        table = client.crypto[staging]
        table.drop()
        client.crypto.create_collection(staging)
        data.foreachPartition(partial(insert_partition, target=staging))
        table.create_index([(key, 1) for key in keys], unique=True)
        count = table.count_documents({})
        if count != data.count():
            raise RuntimeError(f"Sai số dòng {name}")
        table.rename(name, dropTarget=True)
        print("MongoDB", name, count)
        return count


def aggregate(bars, minutes):
    """Gom đúng ranh giới UTC. Giá mở và đóng theo thời điểm, không theo thứ tự phân vùng."""
    size = minutes * 60000
    return (bars.groupBy("symbol", (F.col("open_time_ms") - F.col("open_time_ms") % size).alias("bucket"))
            .agg(F.min_by("open", "open_time_ms").alias("open"),
                 F.max("high").alias("high"), F.min("low").alias("low"),
                 F.max_by("close", "open_time_ms").alias("close"),
                 F.max("close_time_ms").alias("close_time_ms"),
                 *(F.sum(k).alias(k) for k in VOLUMES + ["trade_count"]))
            .withColumnRenamed("bucket", "open_time_ms"))
