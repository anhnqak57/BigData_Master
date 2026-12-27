"""Chỉ báo W-CHT-02 trên nến đã đóng, không dùng giá trị tương lai."""

from collections import deque
from math import fsum, sqrt

from pyspark.sql import functions as F

SCHEMA = """
    symbol STRING, interval STRING, open_time_ms LONG, close DOUBLE,
    base_volume DOUBLE, quote_volume DOUBLE, sma_20 DOUBLE, ema_12 DOUBLE,
    ema_26 DOUBLE, boll_lower DOUBLE, boll_upper DOUBLE, rsi_14 DOUBLE,
    macd DOUBLE, macd_signal DOUBLE, macd_histogram DOUBLE
"""


class Smooth:
    """Khởi tạo từ trung bình n mẫu đầu, sau đó cập nhật theo trọng số alpha."""

    def __init__(self, n, alpha=None):
        self.n = n
        self.alpha = alpha if alpha is not None else 2 / (n + 1)
        self.initial = []
        self.value = None

    def update(self, x):
        if self.value is None:
            self.initial.append(x)
            if len(self.initial) == self.n:
                self.value = fsum(self.initial) / self.n
        else:
            self.value += self.alpha * (x - self.value)
        return self.value


def indicator_rows(rows):
    """Đầu vào đã sắp xếp. Tách trạng thái theo cặp và khung, trả null khi chưa đủ lịch sử."""
    key = None
    for symbol, interval, timestamp, close, base, quote in rows:
        if key != (symbol, interval):
            key = (symbol, interval)
            prices = deque(maxlen=20)
            fast, slow, signal = Smooth(12), Smooth(26), Smooth(9)
            gains, losses = Smooth(14, 1/14), Smooth(14, 1/14)
            previous = None

        prices.append(close)
        average = lower = upper = None
        if len(prices) == 20:
            average = fsum(prices) / 20
            width = 2 * sqrt(fsum((x - average)**2 for x in prices) / 20)
            lower, upper = average - width, average + width

        rsi = None
        if previous is not None:
            change = close - previous
            gain = gains.update(max(change, 0.0))
            loss = losses.update(max(-change, 0.0))
            if gain is not None:
                rsi = 100 * gain / (gain + loss) if gain + loss else 50.0
        previous = close

        short, long = fast.update(close), slow.update(close)
        macd = line = histogram = None
        if long is not None:
            macd = short - long
            line = signal.update(macd)
            if line is not None:
                histogram = macd - line
        yield (symbol, interval, timestamp, close, base, quote, average, short, long,
               lower, upper, rsi, macd, line, histogram)


def technical_indicators(frames):
    """Giữ trọn chuỗi trong một partition để EMA và RSI không khởi tạo lại ở ranh giới ngày."""
    data = None
    for interval, frame in frames.items():
        part = frame.select("symbol", F.lit(interval).alias("interval"), "open_time_ms",
                            "close", "base_volume", "quote_volume")
        data = part if data is None else data.unionByName(part)
    ordered = data.repartition("symbol", "interval").sortWithinPartitions("symbol", "interval", "open_time_ms")
    return data.sparkSession.createDataFrame(ordered.rdd.mapPartitions(indicator_rows), SCHEMA)
