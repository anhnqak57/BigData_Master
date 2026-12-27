"""Một lần chạy Batch trên hai tháng lịch đã đóng, kết thúc trước END_DATE (UTC)."""

import argparse
import os
import time
from datetime import date, datetime, timezone

from pymongo import MongoClient
from pyspark.sql import SparkSession, functions as F

from analytics_jobs import JOBS, analyze
from features import baseline, events, features
from models import clusters, train
from storage import aggregate, publish, read_history


def run(spark, end, counts):
    symbols = os.environ["SYMBOLS"].upper().split(",")
    bars = read_history(spark, symbols, end)
    end_ms = (end - date(1970, 1, 1)).days * 86400000
    days = (end - spark.sql(f"SELECT add_months(date'{end}', -2)").first()[0]).days
    counts["ohlcv_1m"] = publish(bars, "ohlcv_1m", end)
    for minutes, label in [(5, "5m"), (15, "15m"), (60, "1h")]:
        name = f"ohlcv_{label}"
        counts[name] = publish(aggregate(bars, minutes), name, end)
    frame = features(bars).cache()
    counts["bar_features"] = publish(frame, "bar_features", end)
    bars.unpersist()
    spikes = events(frame).cache()
    counts["spike_events"] = publish(spikes, "spike_events", end)
    recent = frame.where(F.col("open_time_ms") >= end_ms - 30 * 86400000)
    counts["volume_baseline"] = publish(baseline(recent), "volume_baseline", end, ["symbol", "hour_of_day"])
    groups = clusters(frame, spikes, end, days)
    counts["coin_clusters"] = publish(groups, "coin_clusters", end, ["symbol", "date"])
    spikes.unpersist()
    if os.getenv("TRAIN", "1") == "1":
        train(frame, end_ms - round(days * .2) * 86400000, end)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--job", choices=("all", "analytics", *JOBS), default="all")
    job = parser.parse_args().job
    started = datetime.now(timezone.utc)
    end = date.fromisoformat(os.getenv("END_DATE") or str(started.date()))
    spark = (SparkSession.builder.appName("BinanceBatch").config("spark.sql.session.timeZone", "UTC")
             .config("spark.sql.adaptive.coalescePartitions.enabled", "false").getOrCreate())
    spark.sparkContext.setLogLevel("WARN")
    counts = {}
    status = "failed"
    timer = time.monotonic()
    try:
        if job == "all":
            run(spark, end, counts)
            spark.catalog.clearCache()
        analyze(spark, end, counts, "analytics" if job == "all" else job)
        status = "success"
    finally:
        with MongoClient(os.environ["MONGO_URI"]) as client:
            client.crypto.batch_runs.insert_one(dict(job=job, started_at=started, end_exclusive=str(end),
                                                      duration_s=time.monotonic()-timer,
                                                      status=status, counts=counts))
        spark.stop()
