import math

from speed_layer.anomaly import BarStats, RedisBarHistory, bar_stats, spike_alerts

MINUTE = 60_000
START = 1797387180000


def _history(n, volume=1000.0, returns=(0.05, -0.05)):
    # Dao động nhẹ quanh giá trị chuẩn để độ lệch chuẩn khác 0.
    return [
        BarStats(START + i * MINUTE, math.log1p(volume * (1 + 0.05 * ((i % 5) - 2))),
                 returns[i % len(returns)])
        for i in range(n)
    ]


def _bar(i, quote_volume=1000.0, open_=100.0, close=100.0, symbol="BTCUSDT"):
    return {"symbol": symbol, "window_start_ms": START + i * MINUTE, "open": open_, "close": close,
            "quote_volume": quote_volume, "trade_count": 50, "taker_buy_ratio": 0.5}


def test_bar_stats():
    stats = bar_stats(_bar(0, quote_volume=999.0, open_=100.0, close=103.0))

    assert stats == BarStats(START, math.log(1000.0), 3.0)


def test_volume_spike_detected():
    alerts, features = spike_alerts(_bar(30, quote_volume=50_000.0), _history(30), 3.0, 20)

    assert [a["alert_type"] for a in alerts] == ["VOLUME_SPIKE"]
    alert = alerts[0]
    assert alert["alert_id"] == f"VOLUME_SPIKE|BTCUSDT|{START + 30 * MINUTE}"
    assert alert["metrics"]["volume_z"] >= 3
    assert alert["event_time_ms"] == START + 30 * MINUTE
    assert alert["severity"] == "high"
    assert features["volume_z"] >= 3


def test_price_spike_direction():
    up, _ = spike_alerts(_bar(30, open_=100.0, close=103.0), _history(30), 3.0, 20)
    down, _ = spike_alerts(_bar(30, open_=100.0, close=97.0), _history(30), 3.0, 20)

    assert [(a["alert_type"], a["direction"]) for a in up] == [("PRICE_SPIKE", "up")]
    assert [(a["alert_type"], a["direction"]) for a in down] == [("PRICE_SPIKE", "down")]


def test_normal_bar_has_no_alert():
    alerts, features = spike_alerts(_bar(30, quote_volume=1000.0), _history(30), 3.0, 20)

    assert alerts == []
    assert abs(features["volume_z"]) < 3


def test_no_alert_without_enough_history():
    alerts, features = spike_alerts(_bar(19, quote_volume=50_000.0), _history(19), 3.0, 20)

    assert alerts == []
    assert features["volume_z"] is None
    assert features["return_z"] is None


def test_flat_history_is_skipped():
    flat = [BarStats(START + i * MINUTE, 5.0, 0.0) for i in range(30)]

    alerts, features = spike_alerts(_bar(30, quote_volume=50_000.0, close=110.0), flat, 3.0, 20)

    assert alerts == []
    assert features["volume_z"] is None and features["return_z"] is None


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


def test_history_key_prefix(redis_client):
    RedisBarHistory(redis_client, 10, key_prefix="team-a").add("BTCUSDT", _history(1)[0])

    assert redis_client.exists("team-a:bars:BTCUSDT") == 1
    assert RedisBarHistory(redis_client, 10).recent("BTCUSDT", START + MINUTE) == []
