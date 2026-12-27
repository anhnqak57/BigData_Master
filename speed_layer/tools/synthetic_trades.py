"""Phát giao dịch giả lập vào Kafka để kiểm thử và demo speed layer.

Message có cùng envelope với crawl layer. Dữ liệu chứa sẵn hai phút đột biến khối lượng
(một phút lệnh lớn mua, một phút đám đông bán), các giao dịch cá voi và một tỷ lệ bản ghi
gửi trùng.

  python -m speed_layer.tools.synthetic_trades --bootstrap localhost:9092 --minutes 30

Mặc định gửi cả lô ngay, mọi nến đóng cùng lúc nên độ trễ đo được không có nghĩa. Với
--realtime, mỗi giao dịch gửi đúng lúc event_time của nó (bắt đầu ở phút tròn kế tiếp), đủ
để đo độ trễ cảnh báo thật qua /metrics.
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


def generate(symbols, minutes, trades_per_minute, spike_minute, whale_every, end_ms, seed,
             crowd_minute=None):
    """Sinh danh sách (time_ms, symbol, envelope) theo thứ tự thời gian, kết thúc ở end_ms.

    Hai phút kịch bản (tính từ 0), khớp với hướng và kiểu ở đặc tả mục 5.1:
    - spike_minute: lệnh lớn, mua. Gấp 3 số lệnh, mỗi lệnh gấp 13 khối lượng, toàn bộ mua
      chủ động, giá tăng 2% → VOLUME_SPIKE direction=buy, kind=large_orders.
    - crowd_minute: đám đông, bán. Gấp 40 số lệnh cỡ thường, toàn bộ bán chủ động, giá giảm 2%
      → VOLUME_SPIKE direction=sell, kind=crowd.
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
            # (hệ số số lệnh, hệ số khối lượng mỗi lệnh, biến động giá cả phút, bên bán chủ động)
            if minute == spike_minute:
                count_mult, qty_mult, drift, maker = 3, 13, 0.02, False
            elif minute == crowd_minute:
                count_mult, qty_mult, drift, maker = 40, 1, -0.02, True
            else:
                count_mult, qty_mult, drift, maker = 1, 1, 0.0, None
            count = trades_per_minute * count_mult
            offsets = sorted(rng.randrange(MINUTE_MS) for _ in range(count))
            for offset in offsets:
                trade_id += 1
                price *= 1 + drift / count + rng.gauss(0, 0.0002)
                qty = base_qty * rng.uniform(0.2, 1.8) * qty_mult
                if whale_every and trade_id % whale_every == 0:
                    qty = base_qty * 30
                events.append((start_ms + minute * MINUTE_MS + offset, symbol,
                               make_envelope(symbol, trade_id, price, qty,
                                             start_ms + minute * MINUTE_MS + offset,
                                             rng.random() < 0.5 if maker is None else maker)))
    events.sort(key=lambda item: item[0])
    return events


def realtime_end_ms(now_ms, minutes):
    """Mốc kết thúc để phút 0 là phút tròn kế tiếp sau now_ms."""
    return (-(-now_ms // MINUTE_MS) + minutes) * MINUTE_MS


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--bootstrap", default="localhost:9092")
    parser.add_argument("--topic", default="crypto_trades")
    parser.add_argument("--symbols", nargs="+", default=list(BASE_PRICES))
    parser.add_argument("--minutes", type=int, default=30)
    parser.add_argument("--trades-per-minute", type=int, default=40)
    # Hai phút đột biến phải sau 20 nến lịch sử (SPIKE_MIN_HISTORY) và cách nhau quá 5 phút
    # (ALERT_COOLDOWN_SECONDS), nếu không cảnh báo thứ hai bị cooldown chặn.
    parser.add_argument("--spike-minute", type=int, default=27,
                        help="phút đột biến kiểu lệnh lớn, hướng mua")
    parser.add_argument("--crowd-minute", type=int, default=21,
                        help="phút đột biến kiểu đám đông, hướng bán")
    parser.add_argument("--whale-every", type=int, default=300)
    parser.add_argument("--duplicate-rate", type=float, default=0.05,
                        help="tỷ lệ message được gửi thêm một lần (giả lập producer gửi lại)")
    parser.add_argument("--end-ms", type=int, default=None,
                        help="mốc thời gian sự kiện cuối, mặc định là hiện tại")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--realtime", action="store_true",
                        help="gửi mỗi giao dịch đúng lúc event_time của nó (bỏ qua --end-ms)")
    args = parser.parse_args()

    from kafka import KafkaProducer

    now_ms = int(time.time() * 1000)
    end_ms = realtime_end_ms(now_ms, args.minutes) if args.realtime else args.end_ms or now_ms
    events = generate(args.symbols, args.minutes, args.trades_per_minute, args.spike_minute,
                      args.whale_every, end_ms, args.seed, args.crowd_minute)
    producer = KafkaProducer(bootstrap_servers=args.bootstrap.split(","), acks="all")
    rng = random.Random(args.seed + 1)
    sent = duplicates = 0
    if args.realtime:
        print(f"Gửi theo thời gian thực {args.minutes} phút, bắt đầu lúc {_iso(events[0][0])}", flush=True)
    for time_ms, symbol, envelope in events:
        if args.realtime:
            time.sleep(max(0.0, time_ms / 1000 - time.time()))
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
