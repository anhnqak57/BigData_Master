"""Nạp nến đóng theo ngày UTC vào HDFS hoặc chuyển giao dịch trực tiếp tới Kafka."""

import argparse
import json
import os
import re
import time
from datetime import date, datetime, timezone
from decimal import Decimal
from types import SimpleNamespace


from binance_crawler import collect_klines

MINUTE = 60_000
DAY = 1440 * MINUTE


def candles(symbol, start):
    """Trả về đúng 1440 nến liên tiếp từ mốc UTC (ms), từ chối ngày thiếu hoặc trùng."""
    result = []
    end = start + DAY
    while start < end:
        args = SimpleNamespace(interval="1m", start=start, end=end - 1, kline_limit=1000)
        page = list(collect_klines(symbol, args, end))
        if not page:
            raise ValueError(f"{symbol}: thiếu nến tại {start}")
        for row in page:
            if row["open_time_ms"] != start or row["close_time_ms"] != start + MINUTE - 1 or start >= end:
                raise ValueError(f"{symbol}: nến không liên tục tại {start}")
            result.append({"symbol": symbol, **row})
            start += MINUTE
    return result


def trade(event):
    return {"source": "binance_spot", "type": "trade", "symbol": event["s"],
            "fetched_at_ms": time.time_ns() // 1_000_000,
            "data": {"trade_id": event["t"], "trade_time_ms": event["T"],
                     "price": event["p"], "quantity": event["q"],
                     "quote_quantity": str(Decimal(event["p"]) * Decimal(event["q"])),
                     "buyer_is_maker": event["m"]}}


def stream(symbols):
    from kafka import KafkaProducer
    from websockets.sync.client import connect

    topics = "/".join(s.lower() + "@trade" for s in symbols)
    producer = KafkaProducer(bootstrap_servers=os.getenv("BROKERS", "kafka:9092"),
                             acks="all", retries=5, linger_ms=20)
    sent = 0
    pending = []
    with connect("wss://data-stream.binance.vision/stream?streams=" + topics) as socket:
        for message in socket:
            record = trade(json.loads(message)["data"])
            pending.append(producer.send("crypto_trades", key=record["symbol"].encode(),
                                         value=json.dumps(record).encode()))
            if len(pending) >= 100:
                for future in pending:
                    future.get(timeout=30)
                sent += len(pending)
                pending.clear()
                if sent == 100 or sent % 10000 == 0:
                    print("Kafka đã xác nhận", sent, "giao dịch")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["history", "stream", "sink"])
    args = parser.parse_args()
    symbols = os.environ["SYMBOLS"].upper().split(",")
    if not all(re.fullmatch("[A-Z0-9]+USDT", s) for s in symbols):
        parser.error("SYMBOLS không hợp lệ")
    if args.mode == "stream":
        stream(symbols)
    else:
        today = datetime.now(timezone.utc).date()
        end = date.fromisoformat(os.environ["END_DATE"]) if os.getenv("END_DATE") else today
        from history import consume, publish
        if end > today or len(set(symbols)) != len(symbols):
            parser.error("Ngày chưa kết thúc hoặc trùng cặp")
        if args.mode == "history":
            publish(symbols, end, candles)
        else:
            consume(symbols, end)
