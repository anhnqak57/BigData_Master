"""Kiểm tra thời gian sàn và tính toàn vẹn nến mà không kết nối Kafka."""

import json
import unittest

from live import Market, MINUTE

NOW = 30_000_000


class LiveTests(unittest.TestCase):
    def setUp(self):
        self.market = Market(["BTCUSDT", "ETHUSDT"])

    def trade(self, ident, price, offset=0, maker=False, symbol="BTCUSDT"):
        data = {"trade_id": ident, "trade_time_ms": NOW + offset,
                "price": str(price), "quantity": "2", "buyer_is_maker": maker}
        self.market.ingest(json.dumps(dict(type="trade", symbol=symbol, data=data)), NOW)

    def snapshot(self, now=NOW):
        return self.market.snapshot("BTCUSDT", now)

    def test_event_order_dedup_and_notional(self):
        self.trade(2, 8, 2, True)
        self.trade(1, 10, 1)
        self.trade(1, 10, 1)
        self.trade(3, 9, 2)
        state = self.snapshot()
        bar, = state["bars"]
        self.assertEqual([bar[k] for k in ("open", "high", "low", "close")], [10, 10, 8, 9])
        self.assertEqual((bar["quote_volume"], bar["buy"]), (54, 38))
        self.assertEqual([t["id"] for t in state["trades"]], [3, 2, 1])
        self.assertEqual(state["activity"][-1], 3)

    def test_invalid_events(self):
        self.trade(1, "NaN")
        self.trade(2, 0)
        self.trade(3, 8, 60000)
        self.market.ingest(b"bad", NOW)
        self.assertFalse(self.snapshot()["bars"])

    def test_window_and_symbol(self):
        self.trade(1, 5, -MINUTE)
        self.trade(1, 7, symbol="ETHUSDT")
        self.trade(2, 6)
        self.assertEqual(len(self.snapshot()["bars"]), 2)
        self.assertEqual(self.snapshot()["markets"][1]["prices"], [7])
        self.assertEqual(self.snapshot()["activity"][-2:], [1, 2])
        self.assertEqual(self.snapshot(NOW+59*MINUTE)["bars"][0]["close"], 6)
        self.assertFalse(self.snapshot(NOW+60*MINUTE)["bars"])


if __name__ == "__main__":
    unittest.main()
