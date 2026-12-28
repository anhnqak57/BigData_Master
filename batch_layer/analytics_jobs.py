"""Chạy độc lập từ snapshot HDFS hoặc nối tiếp các job nến và đột biến."""

import os
from datetime import date

from indicators import technical_indicators
from market import DAY, correlations, patterns
from storage import HDFS, publish

JOBS = ("indicators", "fp-growth", "correlation")


def analyze(spark, end, counts, selected="analytics"):
    def read(name):
        return spark.read.parquet(f"{HDFS}/curated/{name}/as_of={end}")

    end_ms = (end - date(1970, 1, 1)).days * DAY
    if selected in ("analytics", "fp-growth"):
        start = spark.sql(f"SELECT add_months(date'{end}', -2)").first()[0]
        start_ms = (start - date(1970, 1, 1)).days * DAY
        groups, rules = patterns(read("spike_events"), start_ms, end_ms,
                                 float(os.getenv("MIN_SUPPORT", ".003")),
                                 float(os.getenv("MIN_CONFIDENCE", ".1")))
        counts["frequent_itemsets"] = publish(groups, "frequent_itemsets", end, ["itemset_id"])
        counts["association_rules"] = publish(rules, "association_rules", end, ["rule_id"])
    if selected in ("analytics", "correlation"):
        pairs = correlations(read("ohlcv_5m"), end_ms)
        counts["coin_correlations"] = publish(pairs, "coin_correlations", end,
                                              ["period", "symbol_a", "symbol_b"])
    if selected in ("analytics", "indicators"):
        frames = {label: read(f"ohlcv_{label}") for label in ("1m", "5m", "15m", "1h")}
        counts["technical_indicators"] = publish(technical_indicators(frames), "technical_indicators",
                                                 end, ["symbol", "interval", "open_time_ms"])
