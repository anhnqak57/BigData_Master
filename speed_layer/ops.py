"""Số liệu vận hành của speed layer cho Grafana nội bộ (đặc tả mục 10.3), định dạng Prometheus.

Không dùng thư viện ngoài: định dạng text của Prometheus chỉ là các dòng `tên{nhãn} giá trị`
và http.server đủ để Prometheus kéo /metrics. Xuất giá trị thô (mốc nến, bộ đếm) để Grafana tự
tính tuổi và tốc độ: nếu Speed treo thì time() của Grafana vẫn chạy nên tuổi nến vẫn tăng.
"""

import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from pyspark.sql.streaming import StreamingQueryListener

# tên -> (kiểu, mô tả). summary chỉ có _sum và _count; Grafana tính trung bình bằng rate(sum)/rate(count).
METRICS = {
    "speed_batch_duration_seconds": ("gauge", "Thời gian xử lý micro-batch gần nhất theo query, so với TRIGGER_INTERVAL"),
    "speed_input_rows_per_second": ("gauge", "Số dòng vào mỗi giây của micro-batch gần nhất theo query"),
    "speed_batch_input_rows": ("gauge", "Số dòng vào của micro-batch gần nhất theo query"),
    "speed_latest_bar_start_seconds": ("gauge", "Mốc mở (Unix giây) của nến 1 phút mới nhất đã chốt theo cặp; tuổi = time() - giá trị - 60"),
    "speed_alerts_total": ("counter", "Số cảnh báo đã phát theo loại"),
    "speed_alert_latency_seconds": ("summary", "Độ trễ từ lúc sự kiện kết thúc (nến đóng, lệnh khớp) tới lúc phát cảnh báo"),
}


def _labels(labels):
    if not labels:
        return ""
    parts = (f'{key}="{str(value).replace(chr(92), chr(92) * 2).replace(chr(34), chr(92) + chr(34))}"'
             for key, value in sorted(labels.items()))
    return "{" + ",".join(parts) + "}"


class OpsMetrics:
    """Bộ đếm và gauge có nhãn, an toàn giữa các luồng, kết xuất theo định dạng text của Prometheus."""

    def __init__(self):
        self._lock = threading.Lock()
        self._values = {name: {} for name in METRICS}

    def set(self, name, value, **labels):
        self._store(name, "gauge", labels, lambda _: value)

    def inc(self, name, amount=1, **labels):
        self._store(name, "counter", labels, lambda old: (old or 0) + amount)

    def observe(self, name, value, **labels):
        self._store(name, "summary", labels, lambda old: ((old or (0.0, 0))[0] + value, (old or (0.0, 0))[1] + 1))

    def _store(self, name, kind, labels, update):
        if METRICS[name][0] != kind:
            raise KeyError(f"{name} là {METRICS[name][0]}, không dùng được như {kind}")
        key = tuple(sorted(labels.items()))
        with self._lock:
            self._values[name][key] = update(self._values[name].get(key))

    def render(self):
        lines = []
        with self._lock:
            for name, (kind, description) in METRICS.items():
                series = self._values[name]
                if not series:
                    continue
                lines += [f"# HELP {name} {description}", f"# TYPE {name} {kind}"]
                for key, value in series.items():
                    labels = _labels(dict(key))
                    if kind == "summary":
                        lines += [f"{name}_sum{labels} {value[0]}", f"{name}_count{labels} {value[1]}"]
                    else:
                        lines.append(f"{name}{labels} {value}")
        return "\n".join(lines) + "\n"


def record_alerts(metrics, alerts, event_end_offset_ms=0):
    """Đếm cảnh báo đã phát và ghi độ trễ so với lúc sự kiện kết thúc.

    event_time_ms của cảnh báo nến là mốc mở nến, nên nến 1 phút truyền offset 60 000.
    """
    now_ms = time.time() * 1000
    for alert in alerts:
        metrics.inc("speed_alerts_total", alert_type=alert["alert_type"])
        metrics.observe("speed_alert_latency_seconds",
                        (now_ms - alert["event_time_ms"] - event_end_offset_ms) / 1000,
                        alert_type=alert["alert_type"])


class ProgressListener(StreamingQueryListener):
    """Chép số liệu micro-batch mà Spark đã đo sang OpsMetrics, theo tên query."""

    def __init__(self, metrics):
        super().__init__()
        self.metrics = metrics

    def onQueryStarted(self, event):
        pass

    def onQueryProgress(self, event):
        progress = event.progress
        self.metrics.set("speed_batch_duration_seconds", progress.batchDuration / 1000, query=progress.name)
        self.metrics.set("speed_input_rows_per_second", progress.inputRowsPerSecond, query=progress.name)
        self.metrics.set("speed_batch_input_rows", progress.numInputRows, query=progress.name)

    def onQueryIdle(self, event):
        pass

    def onQueryTerminated(self, event):
        pass  # __main__ dừng cả job khi một query dừng, nên Prometheus thấy up == 0; không cần gauge riêng.


def start_metrics_server(metrics, port):
    """Phục vụ GET /metrics trên mọi địa chỉ (Prometheus thường chạy trong container khác)."""

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != "/metrics":
                self.send_error(404)
                return
            body = metrics.render().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass  # Prometheus kéo mỗi 15 giây, không ghi vào log của job.

    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True, name="metrics-server").start()
    return server
