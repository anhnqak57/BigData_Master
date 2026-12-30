"""Kiểm thử tích hợp chỉ đọc trên một hệ thống đã có dữ liệu Batch và Kafka."""

import json
import unittest
from urllib.error import HTTPError
from urllib.request import urlopen


def get(path):
    with urlopen("http://localhost:8080/api/v1/" + path, timeout=15) as response:
        return json.load(response)


class ServingTests(unittest.TestCase):
    def test_market(self):
        result = get("live?symbol=BTCUSDT")
        self.assertTrue(result["trades"])
        self.assertEqual(len(result["activity"]), 30)
        self.assertEqual(result["trades"][0]["price"], result["bars"][-1]["close"])

    def test_pagination(self):
        history = get("history?symbol=BTCUSDT&interval=1m")["data"]
        start = history[0]["open_time_ms"]
        end = history[-1]["close_time_ms"]+1
        q = f"symbol=BTCUSDT&from_ms={start}&to_ms={end}&limit=10"
        candles = get("candles?interval=1m&"+q)
        self.assertEqual(candles["next_from_ms"], history[10]["open_time_ms"])
        self.assertEqual(get("indicators?interval=1m&"+q)["data"][0]["ema_12"],
                         history[0]["indicators"]["ema_12"])
        self.assertEqual(len(get("bar-features?"+q)["data"]), 10)
        spike = get("latest-spikes?symbol=BTCUSDT")["data"][0]
        ts = spike["open_time_ms"]
        self.assertEqual(get(f"spikes/BTCUSDT/{ts}")["data"], spike)
        self.assertEqual(get(f"spikes?symbol=BTCUSDT&from_ms={ts}&to_ms={ts+1}")["data"], [spike])

    def test_analytics(self):
        first = get("correlations?symbol=ETHUSDT&other=BTCUSDT&period=7d")["data"]
        self.assertEqual(first[0]["symbol_a"], "BTCUSDT")
        self.assertEqual(len(get("volume-baseline?symbol=BTCUSDT")["data"]), 24)
        self.assertTrue(get("clusters")["data"])
        self.assertTrue(get("association-rules")["data"])
        self.assertTrue(get("itemsets")["data"])

    def test_runs(self):
        models = get("models")["data"]
        for model in models:
            self.assertNotIn("hdfs_path", model)
            self.assertNotIn("model_path", model)
            self.assertEqual(get(f"models/{model['name']}/{model['version']}")["data"], model)
        self.assertTrue(get("admin/batch-runs")["data"])

    def test_dashboard(self):
        state = get("dashboard/snapshot")
        self.assertEqual(state["closed_ms"] % 60000, 0)
        start = state["closed_ms"] + 60000
        heatmap = get(f"dashboard/market?minutes=10&before={start}")
        self.assertIn("BTCUSDT", heatmap)
        for interval in ("1m", "5m", "15m", "1h"):
            bars = get(f"dashboard/bars?symbol=BTCUSDT&interval={interval}&limit=12&before={start}")
            times = [bar["window_start_ms"] for bar in bars]
            self.assertEqual(len(times), 12)
            self.assertEqual(times, sorted(set(times)))
            self.assertLess(max(times), start)
        events = get(f"dashboard/events?symbol=BTCUSDT&to_ms={start}")
        self.assertTrue(events)
        self.assertEqual(len(events), len({row["window_start_ms"] for row in events}))

    def test_guest(self):
        self.assertIsNone(get("account/session"))
        with self.assertRaises(HTTPError) as caught:
            get("account/chart/BTCUSDT")
        self.assertEqual(caught.exception.code, 401)

    def test_invalid_filter(self):
        for query in ("candles?symbol=BTCUSDT&from_ms=0&to_ms=1&interval=invalid",
                      "live?symbol=WRONG", "correlations?symbol=BTCUSDT&other=BTCUSDT"):
            with self.assertRaises(HTTPError) as caught:
                get(query)
            self.assertIn(caught.exception.code, [400, 422])


if __name__ == "__main__":
    unittest.main()
