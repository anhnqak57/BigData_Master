from unittest import TestCase
from unittest.mock import patch

from pipeline import MINUTE, candles, trade


class PipelineTests(TestCase):
    @patch("pipeline.collect_klines")
    def test_page_boundary(self, collect):
        def page(symbol, args, end):
            for ts in range(args.start, min(args.start + 1000 * MINUTE, end), MINUTE):
                yield {"open_time_ms": ts, "close_time_ms": ts + MINUTE - 1}
        collect.side_effect = page
        self.assertEqual(len(candles("BTCUSDT", 0)), 1440)
        self.assertEqual(collect.call_count, 2)

    @patch("pipeline.collect_klines")
    def test_gap(self, collect):
        collect.return_value = [{"open_time_ms": MINUTE}]
        with self.assertRaises(ValueError):
            candles("BTCUSDT", 0)

    def test_trade(self):
        record = trade(dict(s="ETHUSDT", t=42, T=100, p="0.1", q="0.2", m=False))
        self.assertEqual(record["data"]["quote_quantity"], "0.02")
        self.assertFalse(record["data"]["buyer_is_maker"])

    def test_calendar(self):
        from datetime import date
        from history import start_date
        self.assertEqual(start_date(date(2026, 12, 27)), date(2026, 10, 27))
        self.assertEqual(start_date(date(2024, 4, 30)), date(2024, 2, 29))
        self.assertEqual(start_date(date(2027, 1, 31)), date(2026, 11, 30))
