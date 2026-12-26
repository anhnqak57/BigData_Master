"""Huấn luyện bốn mô hình mẫu theo đúng hợp đồng thư mục mô hình, để kiểm Speed khi batch layer chưa có mô hình.

  python -m speed_layer.tools.sample_models ./models
  ML_MODEL_DIR=./models python -m speed_layer

Mô hình chỉ học quy luật đơn giản trên dữ liệu ngẫu nhiên, để kiểm được bằng mắt:
m1 đánh dấu nến có volume_z lớn, m2 đoán tăng khi return_pct dương, m4a dự báo 1,1 lần
khối lượng nến trước, m4b dự báo 1,001 lần giá đóng. Không dùng cho người dùng cuối.
"""

import json
import random
import sys
from pathlib import Path

from speed_layer.ml import FEATURE_COLUMNS

# tên -> (cột đầu vào, hàm nhãn, chỉ số đánh giá ghi vào meta.json)
SPECS = {
    "m1_anomaly": (["volume_z"], lambda r: r["volume_z"] > 8, {"auc": 0.9}),
    "m2_up_15m": (["return_pct", "volume_z"], lambda r: r["return_pct"] > 0, {"auc": 0.6}),
    "m4a_volume": (["quote_volume_lag_1"], lambda r: 1.1 * r["quote_volume_lag_1"], {"rmse": 123.0}),
    "m4b_price": (["close"], lambda r: 1.001 * r["close"], {"rmse": 31.2}),
}
_CLASSIFIERS = ("m1_anomaly", "m2_up_15m")


def _rows(rng, n=400):
    for _ in range(n):
        row = {c: rng.uniform(0.5, 2.0) for c in FEATURE_COLUMNS}
        row.update(volume_z=rng.uniform(-3, 20), return_pct=rng.uniform(-3, 3),
                   quote_volume_lag_1=rng.uniform(1e6, 5e6), close=rng.uniform(1000, 50000))
        yield row


def train_all(spark, root, version="2026-12-25T12-00-00", seed=3):
    """Lưu bốn mô hình vào {root}/{tên}/{version}/ (model/ rồi meta.json) và trả về các đường dẫn."""
    from pyspark.ml import Pipeline
    from pyspark.ml.classification import LogisticRegression
    from pyspark.ml.feature import VectorAssembler
    from pyspark.ml.regression import LinearRegression

    rng = random.Random(seed)
    paths = []
    for name, (inputs, label, metrics) in SPECS.items():
        rows = list(_rows(rng))
        frame = spark.createDataFrame(
            [tuple(float(r[c]) for c in FEATURE_COLUMNS) + (float(label(r)),) for r in rows],
            FEATURE_COLUMNS + ["label"])
        estimator = LogisticRegression(maxIter=50) if name in _CLASSIFIERS else LinearRegression()
        model = Pipeline(stages=[VectorAssembler(inputCols=inputs, outputCol="features"), estimator]).fit(frame)
        path = Path(root) / name / version
        model.write().overwrite().save(str(path / "model"))
        # meta.json ghi sau cùng: Speed chỉ nạp phiên bản đã có file này.
        (path / "meta.json").write_text(json.dumps({"trained_at": version, "metrics": metrics}))
        paths.append(path)
    return paths


def main():
    if len(sys.argv) != 2:
        print(__doc__.splitlines()[0], "\n ", __doc__.splitlines()[2].strip(), file=sys.stderr)
        return 2
    from speed_layer.__main__ import create_spark

    spark = create_spark("speed-layer-sample-models")
    spark.sparkContext.setLogLevel("ERROR")
    for path in train_all(spark, sys.argv[1]):
        print("đã lưu", path)
    spark.stop()
    return 0


if __name__ == "__main__":
    sys.exit(main())
