import random

from speed_layer.ml import FEATURE_COLUMNS, ModelScorer

START = 1797387180000


def _row(volume_z, i=0, **overrides):
    row = {"symbol": "BTCUSDT", "window_start_ms": START + i * 60_000, "return_pct": 0.1,
           "log_quote_volume": 7.0, "volume_z": volume_z, "return_z": 0.2, "trade_count": 100,
           "taker_buy_ratio": 0.5}
    row.update(overrides)
    return row


def _train_model(spark, path):
    from pyspark.ml import Pipeline
    from pyspark.ml.classification import LogisticRegression
    from pyspark.ml.feature import VectorAssembler

    rng = random.Random(7)
    data = []
    for _ in range(300):
        volume_z = rng.uniform(-3, 12)
        row = _row(volume_z)
        data.append(tuple(float(row[c]) for c in FEATURE_COLUMNS) + (1.0 if volume_z > 5 else 0.0,))
    frame = spark.createDataFrame(data, FEATURE_COLUMNS + ["label"])
    pipeline = Pipeline(stages=[VectorAssembler(inputCols=FEATURE_COLUMNS, outputCol="features"),
                                LogisticRegression(maxIter=50)])
    pipeline.fit(frame).write().overwrite().save(path)


def test_scorer_none_without_path(spark):
    assert ModelScorer.load(spark, None, 0.8) is None


def test_scorer_flags_high_probability(spark, tmp_path):
    path = str(tmp_path / "model")
    _train_model(spark, path)
    scorer = ModelScorer.load(spark, path, 0.8)

    alerts = scorer.score(spark, [_row(10.0, i=1), _row(0.0, i=2), _row(None, i=3)])

    assert [a["alert_id"] for a in alerts] == [f"ML_PUMP_DUMP|BTCUSDT|{START + 60_000}"]
    assert alerts[0]["metrics"]["ml_score"] >= 0.8
    assert alerts[0]["event_time_ms"] == START + 60_000


def test_scorer_handles_empty_input(spark, tmp_path):
    path = str(tmp_path / "model")
    _train_model(spark, path)

    assert ModelScorer.load(spark, path, 0.8).score(spark, []) == []
