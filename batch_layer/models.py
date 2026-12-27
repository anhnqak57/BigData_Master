"""Mô hình chương 9. Phiên bản dùng chung với speed_layer/ml.py."""

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from pymongo import MongoClient
from pyspark.ml import Pipeline, PipelineModel
from pyspark.ml.classification import GBTClassifier, RandomForestClassifier
from pyspark.ml.clustering import KMeans
from pyspark.ml.evaluation import BinaryClassificationEvaluator, ClusteringEvaluator
from pyspark.ml.feature import StandardScaler, VectorAssembler
from pyspark.ml.regression import LinearRegression
from pyspark.sql import functions as F
from pyspark.sql.functions import col as c

from features import order
from storage import HDFS


def register(model, name, metrics, end):
    now = datetime.now(timezone.utc)
    version = now.strftime("%Y-%m-%dT%H-%M-%S-%f")
    path = Path("/models") / name / version
    archive = f"{HDFS}/models/{name}/{version}/model"
    model.write().save(archive)
    model.write().save(str(path / "model"))
    PipelineModel.load(str(path / "model"))
    meta = dict(name=name, version=version, trained_at=now.isoformat(), data_end=str(end),
                metrics=metrics, model_path=str(path / "model"), hdfs_path=archive, status="trained")
    # Speed coi meta.json là dấu hiệu sẵn sàng, nên chỉ công bố sau khi kiểm tra nạp lại.
    temp = path / "meta.tmp"
    temp.write_text(json.dumps(meta, allow_nan=False))
    with MongoClient(os.environ["MONGO_URI"]) as client:
        registry = client.crypto.model_registry
        registry.create_index([("name", 1), ("version", 1)], unique=True)
        registry.insert_one(dict(meta))
    temp.replace(path / "meta.json")
    print(name, version, metrics)


def clusters(frame, spikes, end, days):
    stats = (frame.groupBy("symbol").agg(F.stddev_pop("return_pct").alias("volatility"),
                                          F.avg("quote_volume").alias("mean_volume"))
             .join(spikes.groupBy("symbol").count(), "symbol", "left").fillna({"count": 0})
             .withColumn("spikes_per_day", c("count") / days))
    pipeline = Pipeline(stages=[
        VectorAssembler(inputCols=["volatility", "mean_volume", "spikes_per_day"], outputCol="raw"),
        StandardScaler(inputCol="raw", outputCol="features", withMean=True),
        KMeans(k=3, seed=42)])
    fitted = pipeline.fit(stats)
    out = fitted.transform(stats).cache()
    score = ClusteringEvaluator().evaluate(out)
    centers = fitted.stages[-1].clusterCenters()
    ranking = sorted(range(len(centers)), key=lambda n: centers[n][0])
    labels = F.create_map(*[item for i, group in enumerate(ranking)
                            for item in (F.lit(group), F.lit(["stable", "medium", "volatile"][i]))])
    register(fitted, "m3_clusters", {"silhouette": score}, end)
    return out.select("symbol", F.lit(str(end)).alias("date"), "volatility", "mean_volume",
                      "spikes_per_day", labels[c("prediction")].alias("cluster"))


def train(frame, cutoff, end):
    """Chừa 15 phút trước ranh giới train/test để nhãn tương lai không lọt sang tập kiểm tra."""
    change = (c("future") / c("close") - 1) * 100
    signal = ["volume_z", "volume_ratio", "return_pct", "return_z", "taker_buy_ratio",
              "avg_trade_size_ratio", "trade_count_ratio"] + [f"return_pct_lag_{i}" for i in range(1, 6)]
    lags = [f"quote_volume_lag_{i}" for i in range(1, 6)]
    dataset = (frame.withColumn("future", F.lead("close", 15).over(order()))
               .select("open_time_ms", "hour_of_day", "close", "future", "quote_volume", *signal, *lags)
               .na.drop().cache())
    threshold = float(os.getenv("MOVE_PCT", "0.5"))
    specs = [
        ("m1_anomaly", signal, ((c("volume_z") >= 3) & (F.abs(change) >= threshold)),
         RandomForestClassifier(numTrees=16, maxDepth=6, seed=42), None),
        ("m2_up_15m", signal, change > 0, GBTClassifier(maxIter=8, maxDepth=4, seed=42), None),
        ("m4a_volume", ["hour_of_day", *lags], c("quote_volume"), LinearRegression(), lags[0]),
        ("m4b_price", ["close", *signal], c("future"), LinearRegression(), "close"),
    ]
    for name, inputs, label, estimator, naive in specs:
        data = dataset.withColumn("label", label.cast("double"))
        training = data.where(c("open_time_ms") < cutoff - 900000)
        test = data.where(c("open_time_ms") >= cutoff)
        if not naive and any(part.select("label").distinct().count() != 2 for part in (training, test)):
            raise ValueError(f"{name}: không đủ hai lớp để tính AUC")
        model = Pipeline(stages=[VectorAssembler(inputCols=inputs, outputCol="features"), estimator]).fit(training)
        pred = model.transform(test)
        if naive:
            def rmse(key):
                return F.sqrt(F.avg((c(key) - c("label")) ** 2))
            metrics = pred.agg(rmse("prediction").alias("rmse"), rmse(naive).alias("baseline_rmse")).first().asDict()
        else:
            metrics = {"auc": BinaryClassificationEvaluator().evaluate(pred),
                       "accuracy": pred.agg(F.avg((c("prediction") == c("label")).cast("double"))).first()[0]}
            if name == "m1_anomaly":
                metrics["move_pct"] = threshold
        register(model, name, metrics, end)
    dataset.unpersist()
