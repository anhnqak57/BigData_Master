"""Ghi cảnh báo ra Kafka."""

import json


def kafka_alert_sink(settings):
    """Tạo hàm (spark, alerts) ghi danh sách cảnh báo vào topic cảnh báo, key = symbol.

    Gọi bên trong foreachBatch nên dùng ghi batch thường của Spark.
    """

    def write(spark, alerts):
        if not alerts:
            return
        frame = spark.createDataFrame(
            [(a["symbol"], json.dumps(a, ensure_ascii=False, separators=(",", ":"))) for a in alerts],
            "key string, value string",
        )
        (frame.write.format("kafka")
         .option("kafka.bootstrap.servers", settings.kafka_bootstrap)
         .option("topic", settings.alerts_topic)
         .save())

    return write
