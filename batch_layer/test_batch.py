import math
import unittest

from pyspark.sql import SparkSession

from features import baseline, cooldown, events, features
from storage import aggregate


class BatchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spark = SparkSession.builder.getOrCreate()
        cls.spark.sparkContext.setLogLevel("ERROR")
        rows = []
        for i in range(90):
            volume = 100000. if i == 20 else 10. + (i % 3)
            rows.append(("BTCUSDT", i*60000, i*60000+59999, 100.+i, 102.+i, 99.+i, 101.+i,
                         1., volume, 10, .7, volume*.7))
        cls.bars = cls.spark.createDataFrame(rows, [
            "symbol", "open_time_ms", "close_time_ms", "open", "high", "low", "close",
            "base_volume", "quote_volume", "trade_count", "taker_buy_base_volume", "taker_buy_quote_volume"])
        cls.frame = features(cls.bars).cache()

    def test_history(self):
        rows = self.frame.orderBy("open_time_ms").collect()
        self.assertIsNone(rows[19].volume_z)
        self.assertEqual(rows[80].history_bars, 60)
        self.assertAlmostEqual(rows[20].return_pct, 100/120)
        logs = [math.log(10+i%3) for i in range(20)]
        mean = sum(logs)/20
        std = math.sqrt(sum((x-mean)**2 for x in logs)/20)
        self.assertAlmostEqual(rows[20].volume_z, (math.log(100000)-mean)/std)
        self.assertEqual(baseline(self.frame).first().median, 11.)

    def test_events(self):
        spike = events(self.frame).first()
        self.assertEqual((spike.direction, spike.kind, spike.severity), ("buy", "large_orders", "high"))
        self.assertAlmostEqual(spike.fwd_return_15m, 1500/121)
        self.assertEqual([r.open_time_ms for r in cooldown(self.bars.orderBy("open_time_ms").take(6))],
                         [0, 300000])

    def test_ohlcv(self):
        bar = aggregate(self.bars, 15).orderBy("open_time_ms").first()
        self.assertEqual((bar.open, bar.close, bar.low, bar.high, bar.trade_count), (100, 115, 99, 116, 150))


if __name__ == "__main__":
    unittest.main(argv=["test_batch"])
