"""Tạo bản ghi cảnh báo và chống bắn lặp cảnh báo bằng MongoDB."""

from datetime import datetime, timedelta, timezone

from pymongo.errors import DuplicateKeyError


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


class CooldownGate:
    """Chặn cảnh báo cùng (symbol, loại) phát lại trong cooldown_seconds.

    Khoảng cách tính theo thời gian sự kiện, không theo giờ máy, nên xử lý lại dữ liệu
    cũ cho cùng kết quả. Cảnh báo có thời gian sự kiện sớm hơn cảnh báo đã phát
    (dữ liệu đến muộn) bị chặn.

    Trạng thái nằm trong collection {prefix}_cooldown: document "cooldown:{symbol}:{loại}"
    giữ mốc sự kiện phát gần nhất, document "emitted:{alert_id}" đánh dấu cảnh báo đã phát.
    Cảnh báo đã từng phát luôn được phát lại: Spark có thể chạy lại một micro-batch sau sự cố,
    và nếu chặn lần phát lại thì cảnh báo bị mất khi lần đầu chưa kịp ghi ra Kafka.
    """

    def __init__(self, db, cooldown_seconds, key_prefix="speed"):
        self.cooldown_ms = int(cooldown_seconds) * 1000
        # Khóa chỉ cần sống đủ lâu để chặn spam và nhận ra lần chạy lại batch sau khi khởi động lại.
        self.ttl = timedelta(seconds=max(int(cooldown_seconds) * 2, 86_400))
        self.collection = db[f"{key_prefix}_cooldown"]
        self.collection.create_index("expires_at", expireAfterSeconds=0)

    def _allow(self, alert):
        emitted = {"_id": f"emitted:{alert['alert_id']}"}
        if self.collection.find_one(emitted) is not None:
            return True
        expires_at = datetime.now(timezone.utc) + self.ttl
        try:
            # Upsert có điều kiện: document đã có với mốc trong cooldown thì bộ lọc không khớp,
            # Mongo cố chèn document mới trùng _id và báo DuplicateKeyError. Một thao tác nguyên tử.
            self.collection.update_one(
                {"_id": f"cooldown:{alert['symbol']}:{alert['alert_type']}",
                 "last_event_ms": {"$not": {"$gt": alert["event_time_ms"] - self.cooldown_ms}}},
                {"$set": {"last_event_ms": alert["event_time_ms"], "expires_at": expires_at}},
                upsert=True)
        except DuplicateKeyError:
            return False
        self.collection.replace_one(emitted, {**emitted, "expires_at": expires_at}, upsert=True)
        return True

    def filter(self, alerts):
        """Trả các cảnh báo được phát, xét theo thứ tự thời gian sự kiện."""
        ordered = sorted(alerts, key=lambda a: (a["event_time_ms"], a["alert_id"]))
        return [alert for alert in ordered if self._allow(alert)]
