import json
import random

import pytest

from speed_layer.ml import FEATURE_COLUMNS, MODEL_FIELDS, ModelScorer

START = 1797387180000


def _record(i=0, volume_z=0.0, quote_volume=1000.0, lag1=500.0, close=100.0, **overrides):
    """Bản ghi nến như BarsProcessor tạo: đủ FEATURE_COLUMNS, trường mô hình còn trống."""
    record = {name: 1.0 for name in FEATURE_COLUMNS}
    record.update(symbol="BTCUSDT", window_start_ms=START + i * 60_000, volume_z=volume_z,
                  quote_volume=quote_volume, quote_volume_lag_1=lag1, close=close,
                  **{name: None for name in MODEL_FIELDS})
    record.update(overrides)
    return record


def _save(spark, root, name, version, estimator, inputs, rows, meta=None, complete=True):
    """Huấn luyện một PipelineModel nhỏ và lưu theo bố cục của batch layer."""
    from pyspark.ml import Pipeline
    from pyspark.ml.feature import VectorAssembler

    frame = spark.createDataFrame(
        [tuple(float(r[c]) for c in FEATURE_COLUMNS) + (float(r["label"]),) for r in rows],
        FEATURE_COLUMNS + ["label"])
    model = Pipeline(stages=[VectorAssembler(inputCols=inputs, outputCol="features"), estimator]).fit(frame)
    path = root / name / version
    model.write().overwrite().save(str(path / "model"))
    if complete:
        (path / "meta.json").write_text(json.dumps(meta or {"trained_at": version}))


def _classifier_rows():
    rng = random.Random(7)
    rows = []
    for _ in range(200):
        volume_z = rng.uniform(-3, 12)
        rows.append({**_record(volume_z=volume_z), "label": 1.0 if volume_z > 5 else 0.0})
    return rows


def _regression_rows(factor):
    return [{**_record(lag1=100.0 * (i + 1), close=50.0 + i), "label": factor * 100.0 * (i + 1)}
            for i in range(40)]


def _price_rows():
    return [{**_record(close=50.0 + i), "label": 51.0 + i} for i in range(40)]


@pytest.fixture
def ml():
    from pyspark.ml.classification import LogisticRegression
    from pyspark.ml.regression import LinearRegression

    return LogisticRegression, LinearRegression


def test_scorer_none_without_dir(spark):
    assert ModelScorer.load(spark, None, 0.8) is None


def test_scorer_fills_model_fields_and_flags_anomaly(spark, tmp_path, ml):
    LogisticRegression, LinearRegression = ml
    _save(spark, tmp_path, "m1_anomaly", "v1", LogisticRegression(maxIter=50), ["volume_z"], _classifier_rows())
    _save(spark, tmp_path, "m2_up_15m", "v1", LogisticRegression(maxIter=50), ["volume_z"], _classifier_rows())
    _save(spark, tmp_path, "m4a_volume", "v1", LinearRegression(), ["quote_volume_lag_1"], _regression_rows(2.0))
    _save(spark, tmp_path, "m4b_price", "v3", LinearRegression(), ["close"], _price_rows(),
          meta={"trained_at": "2026-12-25", "metrics": {"rmse": 1.5}})
    scorer = ModelScorer.load(spark, str(tmp_path), 0.5)
    spike, normal, young = (_record(i=1, volume_z=10.0, quote_volume=1000.0, lag1=500.0, close=60.0),
                            _record(i=2, volume_z=0.0), _record(i=3, volume_z=None))

    alerts = scorer.score(spark, [spike, normal, young])

    assert spike["anomaly_score"] > 0.5 > normal["anomaly_score"]
    assert spike["up_prob_15m"] is not None
    # M4a học được "khối lượng = 2 × lag1": dự báo 1000, nến thật 1000 → tỷ lệ 1.
    assert spike["volume_forecast"] == pytest.approx(1000.0, rel=1e-3)
    assert spike["volume_vs_forecast"] == pytest.approx(1.0, rel=1e-3)
    assert spike["price_forecast_15m"] == pytest.approx(61.0, rel=1e-3)
    assert spike["price_forecast_15m_rmse"] == 1.5
    assert spike["model_versions"] == {"m1_anomaly": "v1", "m2_up_15m": "v1", "m4a_volume": "v1",
                                       "m4b_price": "v3"}
    # Nến chưa đủ lịch sử: không chấm, trường mô hình giữ trống.
    assert all(young[name] is None for name in MODEL_FIELDS)
    assert [a["alert_id"] for a in alerts] == [f"ML_PUMP_DUMP|BTCUSDT|{START + 60_000}"]
    assert alerts[0]["metrics"]["anomaly_score"] == spike["anomaly_score"]


def test_registry_uses_latest_complete_version_and_reloads(spark, tmp_path, ml):
    _, LinearRegression = ml
    _save(spark, tmp_path, "m4a_volume", "2026-12-20", LinearRegression(), ["quote_volume_lag_1"],
          _regression_rows(2.0))
    # Phiên bản mới hơn nhưng chưa có meta.json: batch layer đang ghi dở, không được nạp.
    _save(spark, tmp_path, "m4a_volume", "2026-12-25", LinearRegression(), ["quote_volume_lag_1"],
          _regression_rows(3.0), complete=False)
    scorer = ModelScorer.load(spark, str(tmp_path), 0.8, reload_seconds=0)

    first = _record(lag1=500.0)
    scorer.score(spark, [first])
    (tmp_path / "m4a_volume" / "2026-12-25" / "meta.json").write_text("{}")
    second = _record(lag1=500.0)
    scorer.score(spark, [second])

    assert first["volume_forecast"] == pytest.approx(1000.0, rel=1e-3)
    assert first["model_versions"] == {"m4a_volume": "2026-12-20"}
    assert second["volume_forecast"] == pytest.approx(1500.0, rel=1e-3)
    assert second["model_versions"] == {"m4a_volume": "2026-12-25"}
    # Các mô hình chưa có vẫn để trống, không lỗi.
    assert second["anomaly_score"] is None and second["price_forecast_15m"] is None


def test_scorer_without_any_model_leaves_fields_empty(spark, tmp_path):
    scorer = ModelScorer.load(spark, str(tmp_path / "empty"), 0.8)
    record = _record()

    assert scorer.score(spark, [record]) == [] and scorer.score(spark, []) == []
    assert all(record[name] is None for name in MODEL_FIELDS)
