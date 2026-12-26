import math

import pytest

from speed_layer.anomaly import BarStats, RedisBarHistory, bar_stats, spike_alerts

MINUTE = 60_000
START = 1797387180000


def _history(n, volume=1000.0, trade_count=50, returns=(0.05, -0.05)):
    # Dao động nhẹ quanh giá trị chuẩn để độ lệch chuẩn khác 0; trung bình đúng bằng volume
    # khi n chia hết cho 5.
    return [
        BarStats(START + i * MINUTE, volume * (1 + 0.05 * ((i % 5) - 2)), trade_count, 100.0,
                 returns[i % len(returns)])
        for i in range(n)
    ]


def _bar(i, quote_volume=1000.0, open_=100.0, close=100.0, trade_count=50, taker_buy_ratio=0.5,
         symbol="BTCUSDT"):
    return {"symbol": symbol, "window_start_ms": START + i * MINUTE, "open": open_, "close": close,
            "quote_volume": quote_volume, "trade_count": trade_count,
            "taker_buy_ratio": taker_buy_ratio}


def test_bar_stats():
    # return_pct so với giá đóng cửa nến trước (đặc tả 8.2), không phải giá mở cùng nến.
    stats = bar_stats(_bar(1, quote_volume=999.0, open_=101.0, close=103.0, trade_count=3), _history(1))

    assert stats == BarStats(START + MINUTE, 999.0, 3, 103.0, 3.0)
    assert stats.log_quote_volume == math.log(999.0)
    assert stats.avg_trade_size == 333.0
    # Nến đầu tiên của cặp chưa có nến trước: return_pct để trống.
    assert bar_stats(_bar(0, close=103.0), []).return_pct is None


def test_features_compare_bar_with_mean_of_history():
    # Lịch sử: trung bình 1000 quote và 50 lệnh mỗi nến. Nến này gấp đôi cả hai.
    _, features = spike_alerts(_bar(30, quote_volume=2000.0, trade_count=100), _history(30), 3.0, 20)

    assert features["volume_ratio"] == pytest.approx(2.0)
    assert features["trade_count_ratio"] == pytest.approx(2.0)
    assert features["avg_trade_size_ratio"] == pytest.approx(1.0)
    assert features["history_bars"] == 30
    assert features["log_quote_volume"] == math.log(2000.0)
    # Đặc trưng cho mô hình: giờ UTC của nến và 5 nến liền trước (lag 1 là nến gần nhất).
    assert features["hour_of_day"] == 2
    history = _history(30)
    assert features["quote_volume_lag_1"] == history[-1].quote_volume
    assert features["return_pct_lag_5"] == history[-5].return_pct


def test_volume_spike_detected():
    alerts, features = spike_alerts(_bar(30, quote_volume=50_000.0), _history(30), 3.0, 20)

    assert [a["alert_type"] for a in alerts] == ["VOLUME_SPIKE"]
    alert = alerts[0]
    assert alert["alert_id"] == f"VOLUME_SPIKE|BTCUSDT|{START + 30 * MINUTE}"
    assert alert["metrics"]["volume_z"] >= 3
    assert alert["metrics"]["taker_buy_ratio"] == 0.5
    assert alert["event_time_ms"] == START + 30 * MINUTE
    assert alert["severity"] == "high"
    assert alert["direction"] == "mixed" and alert["kind"] == "large_orders"
    assert features["volume_z"] >= 3


def test_volume_spike_direction():
    def direction(**bar):
        alerts, _ = spike_alerts(_bar(30, quote_volume=50_000.0, **bar), _history(30), 3.0, 20)
        return alerts[0]["direction"]

    assert direction(taker_buy_ratio=0.6, close=100.5) == "buy"
    assert direction(taker_buy_ratio=0.4, close=99.5) == "sell"
    # Mua chủ động nhiều nhưng giá không tăng: chưa đủ để gọi là đột biến mua.
    assert direction(taker_buy_ratio=0.9, close=99.5) == "mixed"
    assert direction(taker_buy_ratio=0.5, close=100.5) == "mixed"
    # "Giá tăng" tính theo return_pct (so với nến trước), không theo giá mở cùng nến.
    assert direction(taker_buy_ratio=0.9, open_=99.0, close=99.5) == "mixed"


def test_first_bars_without_previous_close_have_no_return():
    _, first = spike_alerts(_bar(0, close=103.0), [], 3.0, 20)
    assert first["return_pct"] is None and first["return_z"] is None
    # Lịch sử có nến đầu không có return_pct: z-score bỏ nến đó, không lỗi.
    history = [BarStats(START, 1000.0, 50, 100.0, None)] + _history(30)[1:]
    alerts, features = spike_alerts(_bar(30, close=103.0), history, 3.0, 20)
    assert features["return_pct"] == pytest.approx(3.0) and features["return_z"] > 3
    assert [a["alert_type"] for a in alerts] == ["PRICE_SPIKE"]


def test_volume_spike_direction_thresholds_are_configurable():
    bar = _bar(30, quote_volume=50_000.0, taker_buy_ratio=0.55, close=100.5)

    default, _ = spike_alerts(bar, _history(30), 3.0, 20)
    loose, _ = spike_alerts(bar, _history(30), 3.0, 20, buy_ratio=0.55, sell_ratio=0.45)

    assert default[0]["direction"] == "mixed"
    assert loose[0]["direction"] == "buy"


def test_volume_spike_kind():
    # Số lệnh như thường, khối lượng gấp 50: do lệnh to hơn.
    large, _ = spike_alerts(_bar(30, quote_volume=50_000.0, trade_count=50), _history(30), 3.0, 20)
    # Số lệnh cũng gấp 50: quy mô lệnh không đổi, do đám đông.
    crowd, _ = spike_alerts(_bar(30, quote_volume=50_000.0, trade_count=2500), _history(30), 3.0, 20)

    assert large[0]["kind"] == "large_orders"
    assert crowd[0]["kind"] == "crowd"


def test_price_spike_direction():
    up, _ = spike_alerts(_bar(30, open_=100.0, close=103.0), _history(30), 3.0, 20)
    down, _ = spike_alerts(_bar(30, open_=100.0, close=97.0), _history(30), 3.0, 20)

    assert [(a["alert_type"], a["direction"], a["kind"]) for a in up] == [("PRICE_SPIKE", "up", None)]
    assert [(a["alert_type"], a["direction"]) for a in down] == [("PRICE_SPIKE", "down")]


def test_normal_bar_has_no_alert():
    alerts, features = spike_alerts(_bar(30, quote_volume=1000.0), _history(30), 3.0, 20)

    assert alerts == []
    assert abs(features["volume_z"]) < 3


def test_no_alert_without_enough_history():
    alerts, features = spike_alerts(_bar(19, quote_volume=50_000.0), _history(19), 3.0, 20)

    assert alerts == []
    assert features["history_bars"] == 19
    for name in ("volume_z", "return_z", "volume_ratio", "trade_count_ratio", "avg_trade_size_ratio"):
        assert features[name] is None
    # Lag chỉ cần đủ nến tương ứng, không cần đủ min_history.
    assert features["quote_volume_lag_1"] is not None
    _, fresh = spike_alerts(_bar(2), _history(2), 3.0, 20)
    assert fresh["quote_volume_lag_2"] is not None and fresh["quote_volume_lag_3"] is None


def test_flat_history_is_skipped():
    flat = [BarStats(START + i * MINUTE, 1000.0, 50, 100.0, 0.0) for i in range(30)]

    alerts, features = spike_alerts(_bar(30, quote_volume=50_000.0, close=110.0), flat, 3.0, 20)

    assert alerts == []
    assert features["volume_z"] is None and features["return_z"] is None
    # Tỷ lệ so với mức thường vẫn tính được khi lịch sử phẳng.
    assert features["volume_ratio"] == pytest.approx(50.0)


def test_history_add_is_idempotent(redis_client):
    history = RedisBarHistory(redis_client, max_bars=3)
    bars = _history(5)

    for bar in bars:
        history.add("BTCUSDT", bar)
    history.add("BTCUSDT", bars[-1])

    recent = history.recent("BTCUSDT", before_ms=START + 10 * MINUTE)
    assert [b.window_start_ms for b in recent] == [b.window_start_ms for b in bars[2:]]
    assert recent[-1] == bars[-1]
    # add() không tự cắt; recent() chỉ trả tối đa max_bars nến gần nhất trước mốc.
    assert [b.window_start_ms for b in history.recent("BTCUSDT", before_ms=bars[4].window_start_ms)] \
        == [b.window_start_ms for b in bars[1:4]]
    assert history.recent("ETHUSDT", before_ms=START + 10 * MINUTE) == []


def test_history_trim_before(redis_client):
    history = RedisBarHistory(redis_client, max_bars=10)
    bars = _history(5)
    for bar in bars:
        history.add("BTCUSDT", bar)

    history.trim_before("BTCUSDT", bars[2].window_start_ms)

    assert [b.window_start_ms for b in history.recent("BTCUSDT", START + 10 * MINUTE)] == [
        b.window_start_ms for b in bars[2:]]


def test_history_skips_members_of_old_format(redis_client):
    history = RedisBarHistory(redis_client, max_bars=10)
    redis_client.zadd("speed:bars:BTCUSDT", {f"{START}:6.9:0.05": START,  # bản cũ: không có số lệnh
                                             f"{START}:1000.0:50:0.05": START})  # bản cũ: không có giá đóng
    history.add("BTCUSDT", _history(2)[1])

    assert [b.window_start_ms for b in history.recent("BTCUSDT", START + 10 * MINUTE)] == [START + MINUTE]


def test_history_key_prefix(redis_client):
    RedisBarHistory(redis_client, 10, key_prefix="team-a").add("BTCUSDT", _history(1)[0])

    assert redis_client.exists("team-a:bars:BTCUSDT") == 1
    assert RedisBarHistory(redis_client, 10).recent("BTCUSDT", START + MINUTE) == []
