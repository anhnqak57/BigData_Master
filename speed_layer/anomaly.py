"""Bảng chỉ số và phát hiện đột biến giá/khối lượng trên nến 1 phút đã chốt.

Công thức theo chương 8 của đặc tả nghiệp vụ (docs/product/dac-ta-nghiep-vu-v1.0.md).
"Mức thường" là trung bình của các nến lịch sử liền trước của cùng cặp. Batch layer phải
dùng đúng các công thức trong file này để số đột biến trên màn trực tiếp và màn lịch sử khớp nhau.
"""

import math
from dataclasses import dataclass

from .alerts import make_alert

# Dưới mức này coi như lịch sử không biến động; z-score khi đó vô nghĩa và dễ chia cho 0.
_MIN_STD = 1e-12
_RATIO_NAMES = ("volume_z", "return_z", "volume_ratio", "trade_count_ratio", "avg_trade_size_ratio")
# Số nến liền trước đưa vào bảng chỉ số làm đặc trưng cho mô hình (lag 1 là nến gần nhất).
LAGS = 5


@dataclass(frozen=True)
class BarStats:
    """Đặc trưng của một nến dùng làm lịch sử so sánh. Lưu số thô, biến đổi tính khi dùng."""

    window_start_ms: int
    quote_volume: float
    trade_count: int
    close: float
    return_pct: float | None  # None ở nến đầu tiên của cặp: chưa có giá đóng cửa nến trước

    @property
    def log_quote_volume(self):
        # Khối lượng lệch phải rất mạnh: z-score trên giá trị thô bị vài phút lớn kéo lệch.
        # Ingest đã loại khối lượng không dương nên log luôn xác định.
        return math.log(self.quote_volume)

    @property
    def avg_trade_size(self):
        return self.quote_volume / self.trade_count


def bar_stats(bar, history):
    """Tính đặc trưng từ nến (dict có window_start_ms, close, quote_volume, trade_count).

    return_pct là giá đóng cửa so với giá đóng cửa của nến liền trước trong history (đặc tả 8.2);
    chưa có nến trước thì None.
    """
    previous_close = history[-1].close if history else None
    return BarStats(
        int(bar["window_start_ms"]),
        float(bar["quote_volume"]),
        int(bar["trade_count"]),
        float(bar["close"]),
        None if previous_close is None else (bar["close"] - previous_close) * 100.0 / previous_close,
    )


def _mean(values):
    values = list(values)
    return sum(values) / len(values)


def _zscore(value, samples):
    samples = [x for x in samples if x is not None]  # nến đầu tiên của cặp không có return_pct
    if value is None or not samples:
        return None
    mean = _mean(samples)
    std = math.sqrt(sum((x - mean) ** 2 for x in samples) / len(samples))
    if std < _MIN_STD:
        return None
    return (value - mean) / std


def bar_features(bar, history, min_history):
    """Bảng chỉ số của một nến đã chốt so với lịch sử liền trước.

    history là các BarStats của những nến trước nến này, theo thứ tự thời gian. Khi lịch sử
    ít hơn min_history nến, mọi chỉ số so sánh là None (màn ghi "đang tích lũy dữ liệu").
    Z-score là None khi lịch sử không biến động.
    """
    stats = bar_stats(bar, history)
    features = {
        "return_pct": stats.return_pct,
        "log_quote_volume": stats.log_quote_volume,
        "hour_of_day": stats.window_start_ms // 3_600_000 % 24,
        "history_bars": len(history),
        **{name: None for name in _RATIO_NAMES},
    }
    for i in range(1, LAGS + 1):
        previous = history[-i] if len(history) >= i else None
        features[f"quote_volume_lag_{i}"] = previous and previous.quote_volume
        features[f"return_pct_lag_{i}"] = previous and previous.return_pct
    if len(history) >= min_history:
        features.update(
            volume_z=_zscore(stats.log_quote_volume, [h.log_quote_volume for h in history]),
            return_z=_zscore(stats.return_pct, [h.return_pct for h in history]),
            volume_ratio=stats.quote_volume / _mean(h.quote_volume for h in history),
            trade_count_ratio=stats.trade_count / _mean(h.trade_count for h in history),
            avg_trade_size_ratio=stats.avg_trade_size / _mean(h.avg_trade_size for h in history),
        )
    return features


def spike_direction(taker_buy_ratio, return_pct, buy_ratio, sell_ratio):
    """buy: mua chủ động áp đảo và giá tăng; sell: bán chủ động áp đảo và giá giảm; còn lại mixed."""
    if taker_buy_ratio >= buy_ratio and return_pct > 0:
        return "buy"
    if taker_buy_ratio <= sell_ratio and return_pct < 0:
        return "sell"
    return "mixed"


def spike_kind(features):
    """large_orders: khối lượng tăng chủ yếu vì lệnh to hơn; crowd: vì nhiều lệnh hơn."""
    return "large_orders" if features["avg_trade_size_ratio"] >= features["trade_count_ratio"] else "crowd"


def _severity(z, threshold):
    return "high" if abs(z) >= 2 * threshold else "medium"


_DIRECTION_VI = {"buy": "mua", "sell": "bán", "mixed": "hai chiều"}
_KIND_VI = {"large_orders": "lệnh lớn", "crowd": "đám đông"}


def spike_alerts(bar, history, z_threshold, min_history, buy_ratio=0.6, sell_ratio=0.4):
    """So nến với lịch sử gần nhất và trả về (danh sách cảnh báo, bảng chỉ số của nến).

    Bảng chỉ số là kết quả của bar_features; cảnh báo chỉ phát khi có z-score và vượt ngưỡng.
    """
    features = bar_features(bar, history, min_history)
    metrics = {
        **features,
        "open": bar["open"],
        "close": bar["close"],
        "quote_volume": bar["quote_volume"],
        "trade_count": bar["trade_count"],
        "taker_buy_ratio": bar["taker_buy_ratio"],
    }
    symbol = bar["symbol"]
    start_ms = int(bar["window_start_ms"])
    volume_z, return_z = features["volume_z"], features["return_z"]
    alerts = []
    if volume_z is not None and volume_z >= z_threshold:
        # Có volume_z nghĩa là đủ lịch sử, nên return_pct chắc chắn có giá trị.
        direction = spike_direction(bar["taker_buy_ratio"], features["return_pct"], buy_ratio, sell_ratio)
        kind = spike_kind(features)
        alerts.append(make_alert(
            "VOLUME_SPIKE", symbol, start_ms, start_ms, _severity(volume_z, z_threshold), direction,
            metrics,
            f"{symbol}: khối lượng nến 1 phút gấp {features['volume_ratio']:.1f} lần mức thường "
            f"(z = {volume_z:.1f}), hướng {_DIRECTION_VI[direction]}, kiểu {_KIND_VI[kind]}",
            kind=kind,
        ))
    if return_z is not None and abs(return_z) >= z_threshold:
        direction = "up" if return_z > 0 else "down"
        alerts.append(make_alert(
            "PRICE_SPIKE", symbol, start_ms, start_ms, _severity(return_z, z_threshold), direction,
            metrics,
            f"{symbol}: giá {'tăng' if direction == 'up' else 'giảm'} bất thường "
            f"{features['return_pct']:+.2f}% trong 1 phút (z = {return_z:.1f})",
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
            parts = member.split(":")
            if len(parts) != 5:
                # Member của bản trước 2026-12-26 (3 hay 4 trường): bỏ qua, lịch sử tự đầy lại
                # sau max_bars phút thay vì làm job dừng.
                continue
            start_ms, quote_volume, trade_count, close, return_pct = parts
            bars.append(BarStats(int(start_ms), float(quote_volume), int(trade_count), float(close),
                                 None if return_pct == "None" else float(return_pct)))
        return bars

    def add(self, symbol, stats):
        key = self._key(symbol)
        # repr giữ đủ chữ số để float đọc lại đúng bằng giá trị đã ghi.
        member = (f"{stats.window_start_ms}:{stats.quote_volume!r}:{stats.trade_count}:"
                  f"{stats.close!r}:{stats.return_pct!r}")
        with self.client.pipeline(transaction=True) as pipe:
            pipe.zremrangebyscore(key, stats.window_start_ms, stats.window_start_ms)
            pipe.zadd(key, {member: stats.window_start_ms})
            pipe.execute()

    def trim_before(self, symbol, start_ms):
        """Xóa các nến có mốc mở < start_ms."""
        self.client.zremrangebyscore(self._key(symbol), "-inf", f"({start_ms}")
