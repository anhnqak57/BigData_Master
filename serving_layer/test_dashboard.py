"""Kiểm tra giao điểm giữa lịch sử và luồng trực tiếp."""

import unittest

from dashboard import combine
from live import MINUTE


def row(minute, price, volume=10):
    return dict(open_time_ms=minute * MINUTE, open=price, high=price, low=price, close=price,
                trade_count=1, quote_volume=volume, buy=2)


def speed(minute, price):
    data = row(minute, price)
    data["window_start_ms"] = data.pop("open_time_ms")
    return {**data, "volume_z": 3.2, "anomaly_score": 0.89}


class DashboardTests(unittest.TestCase):
    def test_priority_and_missing_data(self):
        now = 4 * MINUTE + 123
        bars = combine("BTCUSDT", "1m", [row(0, 10)], [speed(0, 11), speed(2, 12)],
                       [row(2, 13), row(4, 14)], now, now, 10)
        self.assertEqual([b["close"] for b in bars], [10, 12, 14])
        self.assertEqual([b["closed"] for b in bars], [True, True, False])
        self.assertIsNone(bars[0]["anomaly_score"])
        self.assertEqual(bars[1]["anomaly_score"], 0.89)
        self.assertEqual(bars[2]["taker_buy_ratio"], 0.2)

    def test_aggregation_excludes_duplicate_minutes(self):
        now = 9 * MINUTE
        bars = combine("BTCUSDT", "5m", [row(0, 10)], [speed(4, 12), speed(5, 14)],
                       [row(5, 15), row(6, 11), row(7, 17)], now, now, 10)
        self.assertEqual(bars[0]["quote_volume"], 10)
        last = bars[1]
        self.assertEqual([last[k] for k in ("open", "high", "low", "close")], [14, 17, 11, 17])
        self.assertEqual(last["quote_volume"], 30)
        self.assertEqual(last["trade_count"], 3)
        self.assertIsNone(last["volume_z"])
        self.assertFalse(last["closed"])

    def test_cursor_exclusive(self):
        bars = combine("BTCUSDT", "1m", [], [speed(1, 1), speed(2, 2)], [row(3, 3)],
                       4 * MINUTE, 3 * MINUTE, 1)
        self.assertEqual([b["close"] for b in bars], [2])
