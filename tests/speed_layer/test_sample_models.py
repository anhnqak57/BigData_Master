from speed_layer.ml import MODEL_FIELDS, ModelScorer
from speed_layer.tools.sample_models import SPECS, train_all

from .test_ml import _record


def test_sample_models_follow_contract_and_score_every_field(spark, tmp_path):
    paths = train_all(spark, tmp_path)

    assert sorted(p.parent.name for p in paths) == sorted(SPECS)
    assert all((p / "model").is_dir() and (p / "meta.json").is_file() for p in paths)

    spike = _record(volume_z=15.0, lag1=1000.0, close=100.0, quote_volume=1100.0)
    alerts = ModelScorer.load(str(tmp_path), 0.8).score(spark, [spike])

    assert all(spike[name] is not None for name in MODEL_FIELDS)
    assert abs(spike["volume_forecast"] - 1100.0) < 10 and abs(spike["price_forecast_15m"] - 100.1) < 0.5
    assert spike["price_forecast_15m_rmse"] == 31.2
    assert [a["alert_type"] for a in alerts] == ["ML_PUMP_DUMP"]
