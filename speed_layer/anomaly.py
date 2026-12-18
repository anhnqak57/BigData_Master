"""Phát hiện đột biến giá/khối lượng trên nến 1 phút đã chốt."""

import math
from dataclasses import dataclass

from .alerts import make_alert

# Dưới mức này coi như lịch sử không biến động; z-score khi đó vô nghĩa và dễ chia cho 0.
_MIN_STD = 1e-12


@dataclass(frozen=True)
class BarStats:
    """Đặc trưng của một nến dùng làm lịch sử so sánh."""

    window_start_ms: int
    log_quote_volume: float
    return_pct: float


def bar_stats(bar):
    """Tính đặc trưng từ nến (dict có window_start_ms, open, close, quote_volume).

    Dùng ln(1 + khối lượng) vì khối lượng lệch phải rất mạnh: z-score trên giá trị
    thô bị vài phút giao dịch lớn kéo lệch và báo động giả nhiều.
    """
    return BarStats(
        int(bar["window_start_ms"]),
        math.log1p(bar["quote_volume"]),
        (bar["close"] - bar["open"]) * 100.0 / bar["open"],
    )


def _zscore(value, samples):
    mean = sum(samples) / len(samples)
    std = math.sqrt(sum((x - mean) ** 2 for x in samples) / len(samples))
    if std < _MIN_STD:
        return None
    return (value - mean) / std


def _severity(z, threshold):
    return "high" if abs(z) >= 2 * threshold else "medium"


def spike_alerts(bar, history, z_threshold, min_history):
    """So nến với lịch sử gần nhất và trả về (danh sách cảnh báo, đặc trưng).

    history là các BarStats của những nến trước nến này. Khi lịch sử ít hơn
    min_history nến hoặc không biến động, z-score là None và không có cảnh báo.
    Đặc trưng gồm return_pct, log_quote_volume, volume_z, return_z, dùng tiếp cho mô hình.
    """
    stats = bar_stats(bar)
    volume_z = return_z = None
    if len(history) >= min_history:
        volume_z = _zscore(stats.log_quote_volume, [h.log_quote_volume for h in history])
        return_z = _zscore(stats.return_pct, [h.return_pct for h in history])

    features = {
        "return_pct": stats.return_pct,
        "log_quote_volume": stats.log_quote_volume,
        "volume_z": volume_z,
        "return_z": return_z,
    }
    metrics = {
        **features,
        "open": bar["open"],
        "close": bar["close"],
        "quote_volume": bar["quote_volume"],
        "history_bars": len(history),
    }
    symbol = bar["symbol"]
    start_ms = stats.window_start_ms
    alerts = []
    if volume_z is not None and volume_z >= z_threshold:
        alerts.append(make_alert(
            "VOLUME_SPIKE", symbol, start_ms, start_ms, _severity(volume_z, z_threshold), None,
            metrics,
            f"{symbol}: khối lượng nến 1 phút cao bất thường (z = {volume_z:.1f}), "
            f"{bar['quote_volume']:,.0f} quote",
        ))
    if return_z is not None and abs(return_z) >= z_threshold:
        direction = "up" if return_z > 0 else "down"
        alerts.append(make_alert(
            "PRICE_SPIKE", symbol, start_ms, start_ms, _severity(return_z, z_threshold), direction,
            metrics,
            f"{symbol}: giá {'tăng' if direction == 'up' else 'giảm'} bất thường "
            f"{stats.return_pct:+.2f}% trong 1 phút (z = {return_z:.1f})",
        ))
    return alerts, features


class RedisBarHistory:
    """Lịch sử đặc trưng nến theo từng cặp, lưu trong sorted set speed:bars:{symbol}.

    score là mốc mở nến. add() xóa mọi phần tử cùng mốc trước khi ghi, nên ghi lại
    cùng một nến (Spark chạy lại batch) không làm lịch sử bị trùng. add() không tự cắt
    lịch sử: cắt theo thứ hạng ngay khi ghi sẽ xóa các nến mà lần chạy lại của batch
    còn cần, làm kết quả phát hiện khác lần đầu. Người gọi dùng trim_before() sau khi
    xử lý xong batch.
    """

    def __init__(self, client, max_bars, key_prefix="speed"):
        self.client = client
        self.max_bars = max_bars
        self.key_prefix = key_prefix

    def _key(self, symbol):
        return f"{self.key_prefix}:bars:{symbol}"

    def recent(self, symbol, before_ms):
        """Trả tối đa max_bars nến có mốc mở < before_ms, theo thứ tự thời gian tăng dần."""
        members = self.client.zrevrangebyscore(
            self._key(symbol), f"({before_ms}", "-inf", start=0, num=self.max_bars)
        bars = []
        for member in reversed(members):
            start_ms, log_volume, return_pct = member.split(":")
            bars.append(BarStats(int(start_ms), float(log_volume), float(return_pct)))
        return bars

    def add(self, symbol, stats):
        key = self._key(symbol)
        # repr giữ đủ chữ số để float đọc lại đúng bằng giá trị đã ghi.
        member = f"{stats.window_start_ms}:{stats.log_quote_volume!r}:{stats.return_pct!r}"
        with self.client.pipeline(transaction=True) as pipe:
            pipe.zremrangebyscore(key, stats.window_start_ms, stats.window_start_ms)
            pipe.zadd(key, {member: stats.window_start_ms})
            pipe.execute()

    def trim_before(self, symbol, start_ms):
        """Xóa các nến có mốc mở < start_ms."""
        self.client.zremrangebyscore(self._key(symbol), "-inf", f"({start_ms}")
