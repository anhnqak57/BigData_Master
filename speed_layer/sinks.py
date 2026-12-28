"""Ghi bản ghi ra Kafka và MongoDB từ bên trong foreachBatch."""

import json

from pymongo import ReplaceOne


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


def mongo_upsert_sink(collection, key, index):
    """Tạo hàm (spark, records) ghi đè từng bản ghi vào collection theo _id = record[key].

    Speed chạy lại batch thì ghi đè đúng document cũ, không sinh bản trùng. Serving layer
    đọc trực tiếp các collection này, giống cách nó đọc dữ liệu của batch layer.
    """
    # shortcut: không có TTL, mỗi ngày thêm khoảng 14 nghìn nến (10 cặp); thêm TTL khi chạy dài ngày.
    collection.create_index(index)

    def write(_spark, records):
        if records:
            collection.bulk_write(
                [ReplaceOne({"_id": r[key]}, {**r, "_id": r[key]}, upsert=True) for r in records])

    return write


def fan_out(*sinks):
    """Gộp nhiều sink thành một, ghi lần lượt theo thứ tự truyền vào."""

    def write(spark, records):
        for sink in sinks:
            sink(spark, records)

    return write
