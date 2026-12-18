"""Điểm gắn mô hình Spark MLlib do batch layer huấn luyện (tùy chọn)."""

from pyspark.sql import functions as F
from pyspark.sql.types import DoubleType, LongType, StringType, StructField, StructType

from .alerts import make_alert

# Hợp đồng với batch layer: mô hình nhận đúng các cột này (double) và sinh cột probability,
# trong đó phần tử thứ 2 là xác suất nến có thao túng (nhãn 1).
FEATURE_COLUMNS = ["return_pct", "log_quote_volume", "volume_z", "return_z", "trade_count",
                   "taker_buy_ratio"]

_INPUT_SCHEMA = StructType(
    [StructField("symbol", StringType()), StructField("window_start_ms", LongType())]
    + [StructField(name, DoubleType()) for name in FEATURE_COLUMNS]
)


class ModelScorer:
    """Chấm xác suất thao túng Pump/Dump cho nến 1 phút đã chốt."""

    def __init__(self, model, threshold):
        self.model = model
        self.threshold = threshold

    @classmethod
    def load(cls, spark, path, threshold):
        """Nạp PipelineModel từ path; trả về None khi không cấu hình mô hình."""
        if not path:
            return None
        from pyspark.ml import PipelineModel

        return cls(PipelineModel.load(path), threshold)

    def score(self, spark, rows):
        """Chấm điểm các nến; trả cảnh báo ML_PUMP_DUMP cho nến có xác suất >= ngưỡng.

        rows là dict có symbol, window_start_ms và mọi cột FEATURE_COLUMNS.
        Nến thiếu đặc trưng (ví dụ chưa đủ lịch sử để có z-score) bị bỏ qua.
        """
        complete = [r for r in rows if all(r.get(c) is not None for c in FEATURE_COLUMNS)]
        if not complete:
            return []
        frame = spark.createDataFrame(
            [(r["symbol"], int(r["window_start_ms"]), *(float(r[c]) for c in FEATURE_COLUMNS))
             for r in complete],
            _INPUT_SCHEMA,
        )
        from pyspark.ml.functions import vector_to_array

        scored = self.model.transform(frame).select(
            "symbol", "window_start_ms", vector_to_array("probability")[1].alias("ml_score"),
            *FEATURE_COLUMNS,
        ).where(F.col("ml_score") >= self.threshold)

        alerts = []
        for row in scored.collect():
            metrics = {c: row[c] for c in FEATURE_COLUMNS}
            metrics["ml_score"] = row.ml_score
            alerts.append(make_alert(
                "ML_PUMP_DUMP", row.symbol, row.window_start_ms, row.window_start_ms,
                "high" if row.ml_score >= 0.95 else "medium", None, metrics,
                f"{row.symbol}: mô hình đánh giá khả năng thao túng {row.ml_score:.0%}",
            ))
        return alerts
