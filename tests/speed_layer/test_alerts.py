from speed_layer.alerts import CooldownGate, make_alert

T0 = 1797387180000


def _alert(alert_type="WHALE", symbol="BTCUSDT", offset_s=0, key=None):
    ms = T0 + offset_s * 1000
    return make_alert(alert_type, symbol, ms, key if key is not None else ms, "medium", None, {}, "m")


def _ids(alerts):
    return [a["alert_id"] for a in alerts]


def test_make_alert_fields():
    alert = make_alert("WHALE", "BTCUSDT", T0 + 123, 42, "high", "buy", {"x": 1}, "msg")

    assert alert["alert_id"] == "WHALE|BTCUSDT|42"
    assert alert["event_time_ms"] == T0 + 123
    assert alert["event_time"] == "2026-12-16T02:13:00.123+00:00"
    assert alert["metrics"] == {"x": 1}
    assert alert["kind"] is None
    assert make_alert("VOLUME_SPIKE", "BTCUSDT", T0, T0, "medium", "buy", {}, "m",
                      kind="crowd")["kind"] == "crowd"


def test_gate_suppresses_within_cooldown(redis_client):
    gate = CooldownGate(redis_client, cooldown_seconds=300)
    first, second = _alert(offset_s=0), _alert(offset_s=60)

    assert _ids(gate.filter([first, second])) == [first["alert_id"]]


def test_gate_allows_after_cooldown(redis_client):
    gate = CooldownGate(redis_client, cooldown_seconds=300)
    first, second = _alert(offset_s=0), _alert(offset_s=301)

    assert _ids(gate.filter([first])) == [first["alert_id"]]
    assert _ids(gate.filter([second])) == [second["alert_id"]]


def test_gate_allows_replay_of_same_alert(redis_client):
    gate = CooldownGate(redis_client, cooldown_seconds=300)
    alert = _alert()

    assert _ids(gate.filter([alert])) == [alert["alert_id"]]
    assert _ids(gate.filter([alert])) == [alert["alert_id"]]


def test_gate_replay_keeps_earlier_alert_after_later_one(redis_client):
    # Batch phát A rồi B (cách hơn cooldown). Spark chạy lại batch: cả A và B vẫn phải được phát.
    gate = CooldownGate(redis_client, cooldown_seconds=300)
    batch = [_alert(offset_s=0), _alert(offset_s=400)]

    assert _ids(gate.filter(batch)) == _ids(batch)
    assert _ids(gate.filter(batch)) == _ids(batch)


def test_gate_orders_alerts_in_batch(redis_client):
    gate = CooldownGate(redis_client, cooldown_seconds=300)
    early, late = _alert(offset_s=0), _alert(offset_s=60)

    assert _ids(gate.filter([late, early])) == [early["alert_id"]]


def test_gate_separates_types_and_symbols(redis_client):
    gate = CooldownGate(redis_client, cooldown_seconds=300)
    alerts = [_alert("WHALE", "BTCUSDT"), _alert("WHALE", "ETHUSDT"), _alert("VOLUME_SPIKE", "BTCUSDT")]

    assert sorted(_ids(gate.filter(alerts))) == sorted(_ids(alerts))
