import json
from collections import defaultdict

from speed_layer.tools.synthetic_trades import MINUTE_MS, generate, realtime_end_ms

END = 1797387180000 + 30 * MINUTE_MS


def _by_minute(events):
    minutes = defaultdict(list)
    for time_ms, _, envelope in events:
        payload = json.loads(envelope["payload_json"])
        assert payload["T"] == time_ms
        minutes[(payload["T"] - (END - 30 * MINUTE_MS)) // MINUTE_MS].append(payload)
    return minutes


def test_realtime_end_starts_at_next_minute_boundary():
    now_ms = END - 30 * MINUTE_MS + 12_345
    events = generate(["BTCUSDT"], 3, 5, spike_minute=-1, whale_every=0,
                      end_ms=realtime_end_ms(now_ms, 3), seed=1)
    first = events[0][0]
    # Giao dịch đầu tiên nằm trong phút tròn kế tiếp, không nằm trong quá khứ.
    assert END - 30 * MINUTE_MS + MINUTE_MS <= first < END - 30 * MINUTE_MS + 2 * MINUTE_MS


def test_generate_spike_minutes_match_direction_and_kind_rules():
    minutes = _by_minute(generate(["BTCUSDT"], 30, 40, spike_minute=27, whale_every=0, end_ms=END,
                                  seed=1, crowd_minute=21))

    normal, spike, crowd = minutes[10], minutes[27], minutes[21]
    assert len(normal) == 40 and len(spike) == 120 and len(crowd) == 1600
    # Lệnh lớn, mua: mỗi lệnh to hơn hẳn, toàn bộ mua chủ động (m = false), giá tăng.
    assert all(not p["m"] for p in spike)
    assert float(spike[-1]["p"]) > float(spike[0]["p"]) * 1.015
    assert sum(float(p["q"]) for p in spike) / 120 > 10 * sum(float(p["q"]) for p in normal) / 40
    # Đám đông, bán: lệnh cỡ thường nhưng rất nhiều, toàn bộ bán chủ động, giá giảm.
    assert all(p["m"] for p in crowd)
    assert float(crowd[-1]["p"]) < float(crowd[0]["p"]) * 0.985
    assert sum(float(p["q"]) for p in crowd) / 1600 < 1.5 * sum(float(p["q"]) for p in normal) / 40
