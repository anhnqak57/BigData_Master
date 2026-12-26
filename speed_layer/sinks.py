"""Ghi bản ghi JSON ra Kafka từ bên trong foreachBatch."""

import json


def kafka_json_sink(settings, topic):
    """Tạo hàm (spark, records) ghi danh sách dict vào topic, key = symbol của từng bản ghi.

    Gọi bên trong foreachBatch nên dùng ghi batch thường của Spark. Dùng chung cho cảnh báo
    (crypto_speed_alerts) và bảng chỉ số nến (crypto_speed_bars).
    """

    def write(spark, records):
        if not records:
            return
        frame = spark.createDataFrame(
            [(r["symbol"], json.dumps(r, ensure_ascii=False, separators=(",", ":"))) for r in records],
            "key string, value string",
        )
        (frame.write.format("kafka")
         .option("kafka.bootstrap.servers", settings.kafka_bootstrap)
         .option("topic", topic)
         .save())

    return write
