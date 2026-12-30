"""Bộ nhớ tạm một giờ cho giao dịch Kafka. Mỗi replica tự đọc toàn bộ topic."""

import json
import logging
import math
import os
import re
import threading
import time
from collections import OrderedDict

from kafka import KafkaConsumer, TopicPartition

SYMBOLS = tuple(os.environ.get("SYMBOLS", "BTCUSDT,ETHUSDT").upper().split(","))
if not all(re.fullmatch("[A-Z0-9]+USDT", s) for s in SYMBOLS):
    raise ValueError("SYMBOLS phải gồm các cặp USDT, phân cách bằng dấu phẩy")
MINUTE = 60_000


class Market:
    def __init__(self, symbols=SYMBOLS):
        self.bars = {symbol: {} for symbol in symbols}
        self.tape = {symbol: [] for symbol in symbols}
        self.seen = OrderedDict()
        self.lock = threading.Lock()
        self.connected = False
        self.skipped = 0

    def ingest(self, message, now):
        """Khử trùng theo cặp và mã giao dịch, xác định mở/đóng theo thời gian sàn."""
        try:
            row = json.loads(message)
            symbol, data = row["symbol"], row["data"]
            if row["type"] != "trade" or symbol not in self.bars:
                return
            ts, ident = int(data["trade_time_ms"]), int(data["trade_id"])
            price, qty = float(data["price"]), float(data["quantity"])
            maker = data["buyer_is_maker"]
            if not (now - 3600000 <= ts <= now + 5000):
                return
            if not (price > 0 and qty > 0 and math.isfinite(price*qty) and isinstance(maker, bool)):
                raise ValueError()
        except (KeyError, TypeError, ValueError, OverflowError):
            self.skipped += 1
            return
        key = (symbol, ident)
        minute = ts - ts % MINUTE
        order = (ts, ident)
        with self.lock:
            if key in self.seen:
                return
            self.seen[key] = True
            if len(self.seen) > 250000:
                self.seen.popitem(last=False)
            series = self.bars[symbol]
            if minute not in series:
                for old in list(series):
                    if old < minute - 60 * MINUTE:
                        del series[old]
                series[minute] = dict(open_time_ms=minute, open=price, high=price, low=price,
                                      close=price, trade_count=0, quote_volume=0., buy=0.,
                                      first=order, last=order)
            bar = series[minute]
            if order < bar["first"]:
                bar.update(first=order, open=price)
            if order > bar["last"]:
                bar.update(last=order, close=price)
            bar["high"] = max(bar["high"], price)
            bar["low"] = min(bar["low"], price)
            bar["quote_volume"] += price * qty
            bar["trade_count"] += 1
            if not maker:
                bar["buy"] += price * qty
            tape = self.tape[symbol]
            tape.append(dict(ts=ts, id=ident, price=price, qty=qty, side="sell" if maker else "buy"))
            tape.sort(key=lambda t: (t["ts"], t["id"]), reverse=True)
            del tape[20:]

    def latest(self, now):
        with self.lock:
            items = [dict(item, symbol=symbol) for symbol, rows in self.tape.items()
                     for item in rows if item["ts"] >= now - MINUTE]
        return sorted(items, key=lambda item: item["ts"], reverse=True)[:6]

    def snapshot(self, selected, now):
        start = now - now % MINUTE - 59 * MINUTE
        markets, candles = [], []
        activity = [0] * 30
        with self.lock:
            for symbol, bars in self.bars.items():
                series = [bars[t] for t in sorted(bars) if t >= start]
                for bar in series:
                    idx = (bar["open_time_ms"] - start) // MINUTE - 30
                    if 0 <= idx < 30:
                        activity[idx] += bar["trade_count"]
                if symbol == selected:
                    candles = [{k: v for k, v in b.items() if k not in ("first", "last")} for b in series]
                markets.append(dict(symbol=symbol, prices=[b["close"] for b in series],
                                    first=series[0]["open"] if series else None,
                                    last_ms=series[-1]["last"][0] if series else None))
            trades = [dict(t) for t in self.tape[selected] if t["ts"] >= start]
        return dict(now=now, connected=self.connected, skipped=self.skipped,
                    markets=markets, activity=activity, bars=candles, trades=trades)


def consume(market, stop):
    """Không tham gia group của Speed. Khi kết nối lại, đọc bù tối đa 100.000 tin mỗi partition."""
    topic = "crypto_trades"
    while not stop.is_set():
        client = None
        try:
            client = KafkaConsumer(bootstrap_servers=os.getenv("BROKERS", "kafka:9092"),
                                   group_id=None, enable_auto_commit=False, auto_offset_reset="latest",
                                   request_timeout_ms=15000, api_version_auto_timeout_ms=5000)
            parts = [TopicPartition(topic, p) for p in client.partitions_for_topic(topic) or []]
            if not parts:
                raise RuntimeError("Chưa có topic crypto_trades")
            client.assign(parts)
            starts, ends = client.beginning_offsets(parts), client.end_offsets(parts)
            for part in parts:
                client.seek(part, max(starts[part], ends[part] - 100000))
            while not stop.is_set():
                pages = client.poll(timeout_ms=1000, max_records=2000)
                now = int(time.time() * 1000)
                for page in pages.values():
                    for message in page:
                        market.ingest(message.value, now)
                market.connected = bool(pages) or market.connected
        except Exception:
            logging.exception("Mất kết nối với Kafka, thử lại sau 3 giây")
        finally:
            market.connected = False
            if client:
                client.close()
        stop.wait(3)
