"""Dữ liệu mẫu dùng chung cho test."""

import json


def trade_payload(symbol="BTCUSDT", trade_id=1, price="100", qty="1", time_ms=1797387180000,
                  buyer_is_maker=False):
    """Payload gốc của Binance trade stream."""
    return {
        "e": "trade", "E": time_ms + 5, "s": symbol, "t": trade_id,
        "p": price, "q": qty, "T": time_ms, "m": buyer_is_maker, "M": True,
    }


def envelope(payload):
    """Envelope giống crawl_layer/schema.py của crawl layer."""
    return json.dumps({
        "event_id": f"binance:trade:{payload.get('s')}:{payload.get('t')}",
        "source": "binance",
        "event_type": "trade",
        "symbol": payload.get("s"),
        "event_time": "2026-12-18T00:00:00+00:00",
        "ingested_at": "2026-12-18T00:00:00+00:00",
        "schema_version": 1,
        "payload_json": json.dumps(payload),
    })


def minute_trades(minutes, spike_minute, start_ms=1797387180000):
    """3 giao dịch BTCUSDT mỗi phút; phút spike_minute có khối lượng gấp ~40 lần.

    Khối lượng và giá dao động nhẹ giữa các phút để lịch sử có độ lệch chuẩn khác 0.
    """
    payloads, trade_id = [], 0
    for minute in range(minutes):
        qty = 50.0 if minute == spike_minute else 1.0 + 0.1 * (minute % 5)
        drift = 0.02 * ((minute % 3) - 1)
        for second, price in ((1, 100.0), (30, 100.0 + drift), (59, 100.0 + drift / 2)):
            trade_id += 1
            payloads.append(trade_payload(trade_id=trade_id, price=str(price), qty=str(qty),
                                          time_ms=start_ms + minute * 60_000 + second * 1000))
    return payloads
