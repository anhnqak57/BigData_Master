import unittest

from pyspark.sql import SparkSession

from indicators import indicator_rows, technical_indicators
from market import DAY, STEP, baskets, correlations, patterns


class IndicatorTests(unittest.TestCase):
    def test_warmup_and_order(self):
        rows = [("BTCUSDT", "1m", i*60000, 1.0+i, 2., 3.) for i in range(40)]
        result = list(indicator_rows(rows))
        self.assertIsNone(result[10][7])
        self.assertAlmostEqual(result[11][7], 6.5)
        self.assertIsNone(result[13][11])
        self.assertEqual(result[14][11], 100.)
        self.assertAlmostEqual(result[19][6], 10.5)
        self.assertAlmostEqual(result[19][9], 10.5-2*33.25**.5)
        self.assertAlmostEqual(result[25][12], 7.)
        self.assertIsNone(result[32][13])
        self.assertAlmostEqual(result[33][13], 7.)
        self.assertAlmostEqual(result[33][14], 0.)
        self.assertEqual(result[:25], list(indicator_rows(rows[:25])))

    def test_rsi_wilder(self):
        prices = [10., 11.] * 8
        rows = [("A", "5m", i*STEP, p, 0., 0.) for i, p in enumerate(prices)]
        result = list(indicator_rows(rows))
        self.assertAlmostEqual(result[14][11], 50.)
        self.assertAlmostEqual(result[15][11], 100 * 7.5 / 14)


class MarketTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spark = SparkSession.builder.getOrCreate()
        cls.spark.sparkContext.setLogLevel("ERROR")

    def test_independent_series(self):
        frame = self.spark.createDataFrame(
            [(s, i*STEP, price, 2., 5.) for i in reversed(range(35))
             for s, price in [("A", 10.), ("B", 20.)]],
            ["symbol", "open_time_ms", "close", "base_volume", "quote_volume"])
        result = technical_indicators({"1m": frame, "5m": frame}).collect()
        self.assertEqual(len(result), 140)
        self.assertEqual(sum(r.ema_12 is None for r in result), 44)
        for row in result:
            if row.ema_26 is not None:
                self.assertEqual(row.ema_26, row.close)
                self.assertEqual(row.rsi_14, 50.)
                self.assertEqual(row.boll_upper, row.boll_lower)

    def test_baskets_and_rules(self):
        spikes = self.spark.createDataFrame(
            [("A", 0), ("A", 1), ("B", STEP-1), ("A", STEP), ("B", STEP),
             ("A", 2*STEP), ("A", 4*STEP)], ["symbol", "open_time_ms"])
        grid = baskets(spikes, 0, 4*STEP).orderBy("bucket").collect()
        self.assertEqual([r.items for r in grid], [["A", "B"], ["A", "B"], ["A"], []])
        groups, rules = patterns(spikes, 0, 4*STEP, .5, .5)
        self.assertEqual(groups.where("itemset_id='A,B'").first().freq, 2)
        rule = rules.where("rule_id='A->B'").first()
        self.assertAlmostEqual(rule.support, .5)
        self.assertAlmostEqual(rule.confidence, 2/3)
        self.assertAlmostEqual(rule.lift, 4/3)

    def test_no_events(self):
        spikes = self.spark.createDataFrame([], "symbol string, open_time_ms long")
        groups, rules = patterns(spikes, 0, 4*STEP)
        self.assertEqual(groups.count(), 0)
        self.assertEqual(rules.count(), 0)

    def test_correlation_alignment(self):
        rows = [(s, i*STEP, p) for s, prices in {
            "A": [10., 20., 10., 12., 10.], "B": [20., 40., 20., None, 35.],
            "C": [5.]*5}.items() for i, p in enumerate(prices) if p is not None]
        bars = self.spark.createDataFrame(rows, ["symbol", "open_time_ms", "close"])
        result = correlations(bars, 8*DAY).collect()
        self.assertFalse(any(r.period == "7d" for r in result))
        self.assertEqual(len(result), 6)
        for row in result:
            if row.symbol_b == "B":
                self.assertEqual(row.samples, 2)
                self.assertAlmostEqual(row.pearson, 1.)
            else:
                self.assertIsNone(row.pearson)


if __name__ == "__main__":
    unittest.main(argv=["test_analytics"])
