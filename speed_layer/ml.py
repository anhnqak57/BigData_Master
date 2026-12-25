"""Nạp và chấm điểm các mô hình Spark MLlib do batch layer huấn luyện (đặc tả chương 9).

Hợp đồng với batch layer (chi tiết ở README mục "Mô hình MLlib"):
- Mỗi mô hình nằm ở {ML_MODEL_DIR}/{tên}/{phiên bản}/ gồm thư mục "model" (PipelineModel) và
  file "meta.json" ghi sau cùng (trained_at, metrics). Phiên bản là chuỗi sắp xếp được theo
  thời gian; Speed dùng phiên bản lớn nhất có meta.json, nên không nạp mô hình đang ghi dở.
- PipelineModel nhận DataFrame có đủ FEATURE_COLUMNS (double) và tự chọn cột cần dùng.
- Mô hình phân loại sinh cột probability (phần tử thứ 2 là xác suất lớp dương) hoặc trực tiếp
  cột kết quả; mô hình hồi quy sinh cột prediction.
"""

import json
import logging
import os
import time

from pyspark.sql import functions as F
from pyspark.sql.types import DoubleType, LongType, StringType, StructField, StructType

from .alerts import make_alert
from .anomaly import LAGS

LOG = logging.getLogger("speed_layer")

# tên mô hình -> trường kết quả trong bản ghi nến
MODELS = {
    "m1_anomaly": "anomaly_score",
    "m2_up_15m": "up_prob_15m",
    "m4a_volume": "volume_forecast",
    "m4b_price": "price_forecast_15m",
}
_CLASSIFIERS = ("m1_anomaly", "m2_up_15m")

FEATURE_COLUMNS = [
    "hour_of_day", "open", "high", "low", "close", "quote_volume", "log_quote_volume",
    "trade_count", "taker_buy_ratio", "return_pct", "volume_z", "return_z", "volume_ratio",
    "trade_count_ratio", "avg_trade_size_ratio",
    *(f"quote_volume_lag_{i}" for i in range(1, LAGS + 1)),
    *(f"return_pct_lag_{i}" for i in range(1, LAGS + 1)),
]
# Trường mô hình trong bản ghi nến; None khi chưa có mô hình hoặc nến chưa đủ đặc trưng.
MODEL_FIELDS = (*MODELS.values(), "volume_vs_forecast", "price_forecast_15m_rmse", "model_versions")

_KEY = ("symbol", "window_start_ms")
_INPUT_SCHEMA = StructType(
    [StructField("symbol", StringType()), StructField("window_start_ms", LongType())]
    + [StructField(name, DoubleType()) for name in FEATURE_COLUMNS]
)


class ModelRegistry:
    """Theo dõi thư mục mô hình và giữ đúng một phiên bản đang dùng cho mỗi mô hình (luật 5).

    Phiên bản mới được nạp ở lần kiểm tra kế tiếp, tối đa reload_seconds sau khi batch layer
    ghi xong meta.json.
    """

    def __init__(self, root, reload_seconds):
        self.root = root
        self.reload_seconds = reload_seconds
        self.loaded = {}  # tên -> (phiên bản, PipelineModel, meta)
        self._checked_at = None

    def refresh(self):
        now = time.monotonic()
        if self._checked_at is not None and now - self._checked_at < self.reload_seconds:
            return
        self._checked_at = now
        from pyspark.ml import PipelineModel

        for name in MODELS:
            version = self._latest_version(name)
            if version is None or (name in self.loaded and self.loaded[name][0] == version):
                continue
            path = os.path.join(self.root, name, version)
            with open(os.path.join(path, "meta.json"), encoding="utf-8") as handle:
                meta = json.load(handle)
            self.loaded[name] = (version, PipelineModel.load(os.path.join(path, "model")), meta)
            LOG.info("Nạp mô hình %s phiên bản %s", name, version)

    def _latest_version(self, name):
        # shortcut: chỉ đọc thư mục cục bộ, chuyển sang Hadoop FS khi mô hình nằm trên HDFS/S3.
        folder = os.path.join(self.root, name)
        if not os.path.isdir(folder):
            return None
        versions = [v for v in os.listdir(folder) if os.path.isfile(os.path.join(folder, v, "meta.json"))]
        return max(versions) if versions else None


class ModelScorer:
    """Điền điểm của các mô hình vào bản ghi nến và tạo cảnh báo ML_PUMP_DUMP."""

    def __init__(self, registry, threshold):
        self.registry = registry
        self.threshold = threshold

    @classmethod
    def load(cls, spark, model_dir, threshold, reload_seconds=300):
        """Trả về None khi không cấu hình thư mục mô hình."""
        if not model_dir:
            return None
        return cls(ModelRegistry(model_dir, reload_seconds), threshold)

    def score(self, spark, records):
        """Điền các trường MODEL_FIELDS vào records (tại chỗ) và trả cảnh báo ML_PUMP_DUMP.

        Nến thiếu đặc trưng (chưa đủ lịch sử) bị bỏ qua, trường mô hình giữ None.
        Bốn mô hình chấm trong một plan Spark và một lần collect để giữ mỗi lượt dưới chu kỳ.
        """
        self.registry.refresh()
        complete = [r for r in records if all(r.get(c) is not None for c in FEATURE_COLUMNS)]
        if not complete or not self.registry.loaded:
            return []
        from pyspark.ml.functions import vector_to_array

        scored = spark.createDataFrame(
            [(r["symbol"], int(r["window_start_ms"]), *(float(r[c]) for c in FEATURE_COLUMNS))
             for r in complete],
            _INPUT_SCHEMA,
        )
        fields = []
        for name, (_, model, _) in self.registry.loaded.items():
            field = MODELS[name]
            out = model.transform(scored)
            if name in _CLASSIFIERS:
                value = vector_to_array("probability")[1] if "probability" in out.columns else F.col(field)
            else:
                value = F.col("prediction")
            scored = out.select(*scored.columns, value.cast("double").alias(field))
            fields.append(field)

        versions = {name: version for name, (version, _, _) in self.registry.loaded.items()}
        rmse = self.registry.loaded.get("m4b_price", (None, None, {}))[2].get("metrics", {}).get("rmse")
        by_key = {(r["symbol"], int(r["window_start_ms"])): r for r in complete}
        alerts = []
        for row in scored.select(*_KEY, *fields).collect():
            record = by_key[(row.symbol, row.window_start_ms)]
            record.update({field: row[field] for field in fields}, model_versions=versions)
            forecast = record.get("volume_forecast")
            if forecast is not None and forecast > 0:
                record["volume_vs_forecast"] = record["quote_volume"] / forecast
            if record.get("price_forecast_15m") is not None:
                record["price_forecast_15m_rmse"] = rmse
            score = record.get("anomaly_score")
            if score is not None and score >= self.threshold:
                alerts.append(make_alert(
                    "ML_PUMP_DUMP", record["symbol"], record["window_start_ms"], record["window_start_ms"],
                    "high" if score >= 0.95 else "medium", None,
                    {name: record[name] for name in ("anomaly_score", "volume_z", "return_z", "volume_ratio",
                                                     "taker_buy_ratio", "quote_volume")},
                    f"{record['symbol']}: mô hình chấm nến bất thường {score:.0%}",
                ))
        return alerts
