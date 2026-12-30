"""Kafka vận chuyển từng cặp/ngày. Consumer gộp cả thị trường thành một file UTC."""

import calendar
import gzip
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import requests
from kafka import KafkaConsumer, KafkaProducer, TopicPartition

TOPIC = "crypto_klines_1m"
BROKERS = os.getenv("BROKERS", "kafka:9092")
WEBHDFS = os.getenv("WEBHDFS", "http://namenode:9870/webhdfs/v1")


def start_date(end):
    month = (end.month - 3) % 12 + 1
    year = end.year - int(end.month <= 2)
    return date(year, month, min(end.day, calendar.monthrange(year, month)[1]))


def hdfs(method, path, op, **params):
    response = requests.request(method, WEBHDFS + path, timeout=30, allow_redirects=False,
                                params={"op": op, "user.name": "root", **params})
    if response.status_code == 404 and op == "GETFILESTATUS":
        return None
    response.raise_for_status()
    return response


def missing(symbols, end):
    # Tách tập cặp để thay đổi danh sách không làm mất lịch sử của lần chạy trước.
    root = "/lambda/raw/binance/spot/klines_1m/v1/" + "-".join(sorted(symbols))
    day = start_date(end)
    paths = {}
    while day < end:
        path = f"{root}/dt={day}/klines_1m_{day}.jsonl.gz"
        if hdfs("GET", path, "GETFILESTATUS") is None:
            paths[str(day)] = path
        day += timedelta(days=1)
    return paths


def publish(symbols, end, fetch):
    """Chỉ đọc metadata HDFS. Toàn bộ nến đi qua Kafka trước khi lưu."""
    producer = KafkaProducer(bootstrap_servers=BROKERS, acks="all", retries=5)
    with ThreadPoolExecutor(max_workers=5) as pool:
        for day in missing(symbols, end):
            start = (date.fromisoformat(day) - date(1970, 1, 1)).days * 86400000
            pages = [pool.submit(fetch, s, start) for s in symbols]
            for symbol, page in zip(symbols, pages):
                payload = b"".join((json.dumps(row, separators=(",", ":")) + "\n").encode()
                                   for row in page.result())
                producer.send(TOPIC, key=f"{day}:{symbol}".encode(), partition=0,
                              value=gzip.compress(payload, compresslevel=2, mtime=0)).get(timeout=60)
            print("Kafka", day, len(symbols) * 1440)
    producer.close()


def write_day(path, data):
    folder = path.rsplit("/", 1)[0]
    hdfs("PUT", folder, "MKDIRS")
    temp = f"{folder}/.pending-{time.time_ns()}"
    redirect = hdfs("PUT", temp, "CREATE", overwrite="false")
    requests.put(redirect.headers["Location"], data=data, timeout=60,
                 headers={"Content-Type": "application/octet-stream"}).raise_for_status()
    if not hdfs("PUT", temp, "RENAME", destination=path).json()["boolean"]:
        raise RuntimeError(f"Không thể công bố {path}")


def consume(symbols, end):
    """Phát lại topic hữu hạn từ đầu, dùng file hoàn chỉnh làm mốc khôi phục."""
    pending = missing(symbols, end)
    if not pending:
        print("HDFS đã đủ hai tháng")
        return
    consumer = KafkaConsumer(bootstrap_servers=BROKERS, enable_auto_commit=False,
                             group_id=None, consumer_timeout_ms=180000, auto_offset_reset="earliest")
    partition = TopicPartition(TOPIC, 0)
    consumer.assign([partition])
    consumer.seek_to_beginning(partition)
    buffer = {}
    for message in consumer:
        day, symbol = message.key.decode().split(":")
        if day not in pending or symbol not in symbols:
            continue
        rows = gzip.decompress(message.value)
        start = (date.fromisoformat(day) - date(1970, 1, 1)).days * 86400000
        if rows.count(b"\n") != 1440:
            raise ValueError(message.key)
        for index, line in enumerate(rows.splitlines()):
            row = json.loads(line)
            if (row["symbol"] != symbol or row["open_time_ms"] != start + index * 60000
                    or row["interval"] != "1m" or not row["closed_at_run_start"]):
                raise ValueError(message.key)
        buffer.setdefault(day, {})[symbol] = rows
        if len(buffer[day]) == len(symbols):
            data = b"".join(buffer[day][s] for s in sorted(symbols))
            write_day(pending[day], gzip.compress(data, compresslevel=3, mtime=0))
            print("HDFS", pending.pop(day), len(symbols) * 1440, "offset", message.offset)
            del buffer[day]
        if not pending:
            break
    consumer.close()
    if pending:
        raise RuntimeError(f"Thiếu dữ liệu Kafka cho {list(pending)}")
