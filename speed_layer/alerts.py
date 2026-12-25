"""Tạo bản ghi cảnh báo và chống bắn lặp cảnh báo bằng Redis."""

from datetime import datetime, timezone


def iso_from_ms(ms):
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat(timespec="milliseconds")


def make_alert(alert_type, symbol, event_time_ms, key, severity, direction, metrics, message,
               kind=None):
    """Tạo cảnh báo theo định dạng của topic crypto_speed_alerts.

    alert_id = "{alert_type}|{symbol}|{key}" cố định cho cùng một sự kiện, để khi
    Spark chạy lại batch thì serving layer upsert đè lên chứ không sinh cảnh báo mới.
    event_time_ms là thời gian sự kiện (mili giây UTC), dùng cho cooldown.
    kind (large_orders/crowd) chỉ có ở VOLUME_SPIKE.
    """
    return {
        "alert_id": f"{alert_type}|{symbol}|{key}",
        "alert_type": alert_type,
        "symbol": symbol,
        "event_time": iso_from_ms(event_time_ms),
        "event_time_ms": int(event_time_ms),
        "severity": severity,
        "direction": direction,
        "kind": kind,
        "metrics": metrics,
        "message": message,
        "detected_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
    }


# KEYS[1]: mốc thời gian sự kiện của cảnh báo được phát gần nhất cho (symbol, loại).
# KEYS[2]: đánh dấu alert_id này đã từng được phát.
# ARGV: event_time_ms, cooldown_ms, ttl_seconds.
# Cảnh báo đã từng phát luôn được phát lại: Spark có thể chạy lại một micro-batch sau sự cố,
# và nếu chặn lần phát lại thì cảnh báo bị mất khi lần đầu chưa kịp ghi ra Kafka.
_COOLDOWN_SCRIPT = """
if redis.call('EXISTS', KEYS[2]) == 1 then
  return 1
end
local last = redis.call('GET', KEYS[1])
if last and (tonumber(ARGV[1]) - tonumber(last)) < tonumber(ARGV[2]) then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
redis.call('SET', KEYS[2], '1', 'EX', ARGV[3])
return 1
"""


class CooldownGate:
    """Chặn cảnh báo cùng (symbol, loại) phát lại trong cooldown_seconds.

    Khoảng cách tính theo thời gian sự kiện, không theo giờ máy, nên xử lý lại dữ liệu
    cũ cho cùng kết quả. Cảnh báo có thời gian sự kiện sớm hơn cảnh báo đã phát
    (dữ liệu đến muộn) bị chặn.
    """

    def __init__(self, client, cooldown_seconds, key_prefix="speed"):
        self.key_prefix = key_prefix
        self.cooldown_ms = int(cooldown_seconds) * 1000
        # Khóa chỉ cần sống đủ lâu để chặn spam và nhận ra lần chạy lại batch sau khi khởi động lại.
        self.ttl_seconds = max(int(cooldown_seconds) * 2, 86_400)
        self._script = client.register_script(_COOLDOWN_SCRIPT)

    def filter(self, alerts):
        """Trả các cảnh báo được phát, xét theo thứ tự thời gian sự kiện."""
        allowed = []
        for alert in sorted(alerts, key=lambda a: (a["event_time_ms"], a["alert_id"])):
            keys = [
                f"{self.key_prefix}:cooldown:{alert['symbol']}:{alert['alert_type']}",
                f"{self.key_prefix}:emitted:{alert['alert_id']}",
            ]
            args = [alert["event_time_ms"], self.cooldown_ms, self.ttl_seconds]
            if self._script(keys=keys, args=args) == 1:
                allowed.append(alert)
        return allowed
