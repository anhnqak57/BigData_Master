"""Chạy speed layer: python -m speed_layer (cấu hình qua biến môi trường, xem README)."""

import logging
import os
import sys

import pyspark
from pymongo import MongoClient
from pyspark.errors import StreamingQueryException
from pyspark.sql import SparkSession

from .config import Settings
from .job import build_queries
from .ops import OpsMetrics, ProgressListener, start_metrics_server

LOG = logging.getLogger("speed_layer")


def create_spark(app_name="speed-layer"):
    # Chạy local: worker Python phải cùng phiên bản với driver (tránh PYTHON_VERSION_MISMATCH).
    os.environ.setdefault("PYSPARK_PYTHON", sys.executable)
    # Connector Kafka phải cùng phiên bản với Spark; tải từ Maven khi JVM khởi động lần đầu.
    package = os.getenv(
        "SPARK_KAFKA_PACKAGE", f"org.apache.spark:spark-sql-kafka-0-10_2.13:{pyspark.__version__}")
    return (
        SparkSession.builder.appName(app_name)
        .config("spark.jars.packages", package)
        # Mặc định 1g của Spark cộng Batch làm máy 8 GB hết RAM; Compose đặt 512m.
        .config("spark.driver.memory", os.getenv("SPARK_DRIVER_MEMORY", "1g"))
        # JDK 21 G1 báo OOM giả khi GCLocker giữ quá 2 lần thử cấp phát, dù heap còn trống.
        .config(
            "spark.driver.extraJavaOptions",
            "-XX:+UnlockDiagnosticVMOptions -XX:GCLockerRetryAllocationCount=100",
        )
        .config("spark.ui.showConsoleProgress", "false")
        # Kho trạng thái của Spark UI mặc định giữ 1000 lượt SQL, job và stage. Speed có 4 query
        # micro-batch mỗi 5 giây nên kho này chiếm hàng trăm MB heap và làm driver 512m hết bộ nhớ.
        .config("spark.ui.enabled", "false")
        .config("spark.sql.ui.retainedExecutions", "50")
        .config("spark.ui.retainedJobs", "100")
        .config("spark.ui.retainedStages", "100")
        .config("spark.ui.retainedTasks", "1000")
        # Mốc cửa sổ và chuỗi thời gian đầu ra theo UTC, không phụ thuộc múi giờ máy chạy.
        .config("spark.sql.session.timeZone", "UTC")
        # Số partition của state store cố định theo checkpoint; đổi sau khi đã chạy cần xóa checkpoint.
        .config("spark.sql.shuffle.partitions", os.getenv("SPARK_SHUFFLE_PARTITIONS", "4"))
        .getOrCreate()
    )


def main():
    logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"),
                        format="%(asctime)s %(levelname)s %(name)s - %(message)s")
    settings = Settings.from_env()
    mongo = MongoClient(settings.mongo_uri, serverSelectionTimeoutMS=5000)
    mongo.admin.command("ping")

    metrics = OpsMetrics()
    if settings.metrics_port:
        start_metrics_server(metrics, settings.metrics_port)
        LOG.info("Số liệu vận hành cho Prometheus tại cổng %s, đường dẫn /metrics", settings.metrics_port)

    spark = create_spark()
    spark.sparkContext.setLogLevel(os.getenv("SPARK_LOG_LEVEL", "WARN"))
    spark.streams.addListener(ProgressListener(metrics))
    queries = build_queries(spark, settings, mongo[settings.mongo_db], metrics)
    LOG.info("Đã khởi động %s query: %s", len(queries), ", ".join(q.name for q in queries))
    exit_code = 0
    try:
        spark.streams.awaitAnyTermination()
    except KeyboardInterrupt:
        LOG.info("Đang dừng các query...")
    except StreamingQueryException:
        # Một query lỗi thì dừng cả job để trình giám sát (Kubernetes, systemd) khởi động lại.
        exit_code = 1
    finally:
        for query in queries:
            if query.exception() is not None:
                exit_code = 1
                LOG.error("Query %s lỗi: %s", query.name, query.exception())
            query.stop()
        spark.stop()
        mongo.close()
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
