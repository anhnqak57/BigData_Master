from types import SimpleNamespace
from urllib.request import urlopen

from speed_layer.ops import OpsMetrics, ProgressListener, start_metrics_server

T0 = 1797387180000


def _lines(text):
    return [line for line in text.splitlines() if line and not line.startswith("#")]


def test_counters_and_gauges_render_in_prometheus_text_format():
    metrics = OpsMetrics()
    metrics.inc("speed_alerts_total", alert_type="WHALE")
    metrics.inc("speed_alerts_total", alert_type="WHALE")
    metrics.inc("speed_alerts_total", alert_type="VOLUME_SPIKE")
    metrics.set("speed_latest_bar_start_seconds", T0 / 1000, symbol="BTCUSDT")
    metrics.set("speed_latest_bar_start_seconds", T0 / 1000 + 60, symbol="BTCUSDT")  # ghi đè

    text = metrics.render()

    assert "# TYPE speed_alerts_total counter" in text
    assert "# TYPE speed_latest_bar_start_seconds gauge" in text
    assert 'speed_alerts_total{alert_type="WHALE"} 2' in _lines(text)
    assert 'speed_alerts_total{alert_type="VOLUME_SPIKE"} 1' in _lines(text)
    assert f'speed_latest_bar_start_seconds{{symbol="BTCUSDT"}} {T0 / 1000 + 60}' in _lines(text)


def test_observe_records_summary_sum_and_count():
    metrics = OpsMetrics()
    metrics.observe("speed_alert_latency_seconds", 12.5, alert_type="WHALE")
    metrics.observe("speed_alert_latency_seconds", 7.5, alert_type="WHALE")

    lines = _lines(metrics.render())

    assert "# TYPE speed_alert_latency_seconds summary" in metrics.render()
    assert 'speed_alert_latency_seconds_sum{alert_type="WHALE"} 20.0' in lines
    assert 'speed_alert_latency_seconds_count{alert_type="WHALE"} 2' in lines


def test_unknown_metric_is_rejected():
    try:
        OpsMetrics().inc("not_declared")
    except KeyError:
        return
    raise AssertionError("phải từ chối số liệu chưa khai báo")


def test_progress_listener_exports_batch_metrics():
    metrics = OpsMetrics()
    listener = ProgressListener(metrics)
    progress = SimpleNamespace(name="bars", batchDuration=4200, inputRowsPerSecond=812.5, numInputRows=4062)

    listener.onQueryProgress(SimpleNamespace(progress=progress))

    lines = _lines(metrics.render())
    assert 'speed_batch_duration_seconds{query="bars"} 4.2' in lines
    assert 'speed_input_rows_per_second{query="bars"} 812.5' in lines
    assert 'speed_batch_input_rows{query="bars"} 4062' in lines


def test_metrics_server_serves_prometheus_endpoint():
    metrics = OpsMetrics()
    metrics.inc("speed_alerts_total", alert_type="WHALE")
    server = start_metrics_server(metrics, port=0)  # cổng ngẫu nhiên còn trống
    try:
        port = server.server_address[1]
        with urlopen(f"http://127.0.0.1:{port}/metrics", timeout=5) as response:
            assert response.status == 200
            assert response.headers["Content-Type"].startswith("text/plain")
            body = response.read().decode()
        assert 'speed_alerts_total{alert_type="WHALE"} 1' in _lines(body)
        try:
            urlopen(f"http://127.0.0.1:{port}/other", timeout=5)
        except Exception as error:  # noqa: BLE001 - HTTPError 404
            assert "404" in str(error)
        else:
            raise AssertionError("đường dẫn khác /metrics phải trả 404")
    finally:
        server.shutdown()
        server.server_close()
