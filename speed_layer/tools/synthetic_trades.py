"""Phát giao dịch giả lập vào Kafka để kiểm thử và demo speed layer.

Message có cùng envelope với crawl layer. Dữ liệu chứa sẵn một phút đột biến
khối lượng/giá, các giao dịch cá voi và một tỷ lệ bản ghi gửi trùng.

  python -m speed_layer.tools.synthetic_trades --bootstrap localhost:9092 --minutes 30
"""

import argparse
import json
import random
import sys
import time
from datetime import datetime, timezone

BASE_PRICES = {"BTCUSDT": 44_000.0, "ETHUSDT": 1_400.0}
MINUTE_MS = 60_000


def _iso(ms):
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat()


def make_envelope(symbol, trade_id, price, qty, time_ms, buyer_is_maker):
    payload = {"e": "trade", "E": time_ms + 3, "s": symbol, "t": trade_id,
               "p": f"{price:.2f}", "q": f"{qty:.6f}", "T": time_ms, "m": buyer_is_maker, "M": True}
    return {
        "event_id": f"binance:trade:{symbol}:{trade_id}",
        "source": "binance",
        "event_type": "trade",
        "symbol": symbol,
        "event_time": _iso(time_ms),
        "ingested_at": _iso(time_ms + 10),
        "schema_version": 1,
        "payload_json": json.dumps(payload, separators=(",", ":")),
    }


def generate(symbols, minutes, trades_per_minute, spike_minute, whale_every, end_ms, seed):
    """Sinh danh sách (symbol, envelope) theo thứ tự thời gian, kết thúc ở end_ms.

    Phút spike_minute (tính từ 0) có khối lượng gấp 40 lần và giá tăng 2%.
    Cứ whale_every giao dịch thì có một giao dịch khối lượng lớn (cá voi).
    """
    rng = random.Random(seed)
    start_ms = (end_ms // MINUTE_MS - minutes) * MINUTE_MS
    events = []
    for symbol in symbols:
        price = BASE_PRICES.get(symbol, 100.0)
        base_qty = 50_000.0 / price  # khoảng 50 000 quote mỗi giao dịch
        trade_id = 1_000_000
        for minute in range(minutes):
            spike = minute == spike_minute
            count = trades_per_minute * (3 if spike else 1)
            offsets = sorted(rng.randrange(MINUTE_MS) for _ in range(count))
            for i, offset in enumerate(offsets):
                trade_id += 1
                step = 0.02 / count if spike else 0.0
                price *= 1 + step + rng.gauss(0, 0.0002)
                qty = base_qty * rng.uniform(0.2, 1.8) * (13 if spike else 1)
                if whale_every and trade_id % whale_every == 0:
                    qty = base_qty * 30
                events.append((start_ms + minute * MINUTE_MS + offset, symbol,
                               make_envelope(symbol, trade_id, price, qty,
                                             start_ms + minute * MINUTE_MS + offset,
                                             rng.random() < 0.5)))
    events.sort(key=lambda item: item[0])
    return [(symbol, envelope) for _, symbol, envelope in events]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--bootstrap", default="localhost:9092")
    parser.add_argument("--topic", default="crypto_trades")
    parser.add_argument("--symbols", nargs="+", default=list(BASE_PRICES))
    parser.add_argument("--minutes", type=int, default=30)
    parser.add_argument("--trades-per-minute", type=int, default=40)
    parser.add_argument("--spike-minute", type=int, default=25)
    parser.add_argument("--whale-every", type=int, default=300)
    parser.add_argument("--duplicate-rate", type=float, default=0.05,
                        help="tỷ lệ message được gửi thêm một lần (giả lập producer gửi lại)")
    parser.add_argument("--end-ms", type=int, default=None,
                        help="mốc thời gian sự kiện cuối, mặc định là hiện tại")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    from kafka import KafkaProducer

    events = generate(args.symbols, args.minutes, args.trades_per_minute, args.spike_minute,
                      args.whale_every, args.end_ms or int(time.time() * 1000), args.seed)
    producer = KafkaProducer(bootstrap_servers=args.bootstrap.split(","), acks="all")
    rng = random.Random(args.seed + 1)
    sent = duplicates = 0
    for symbol, envelope in events:
        key = symbol.encode("utf-8")
        value = json.dumps(envelope, separators=(",", ":")).encode("utf-8")
        producer.send(args.topic, key=key, value=value)
        sent += 1
        if rng.random() < args.duplicate_rate:
            producer.send(args.topic, key=key, value=value)
            duplicates += 1
    producer.flush(timeout=60)
    producer.close()
    print(f"Đã gửi {sent} giao dịch và {duplicates} bản trùng vào {args.topic}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
