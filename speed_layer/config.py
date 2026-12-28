"""Cấu hình speed layer, đọc từ biến môi trường."""

import json
import os
from dataclasses import dataclass, field


def _env(name, default):
    value = os.getenv(name)
    return default if value is None or value.strip() == "" else value.strip()


@dataclass(frozen=True)
class Settings:
    kafka_bootstrap: str = "localhost:9092"
    input_topic: str = "crypto_trades"
    metrics_topic: str = "crypto_speed_metrics"
    alerts_topic: str = "crypto_speed_alerts"
    bars_topic: str = "crypto_speed_bars"
    # earliest dùng khi muốn xử lý lại dữ liệu cũ trong Kafka; chỉ áp dụng khi chưa có checkpoint.
    starting_offsets: str = "latest"
    mongo_uri: str = "mongodb://localhost:27017"
    # Database chung với batch layer; speed chỉ ghi các collection có tiền tố state_prefix.
    mongo_db: str = "crypto"
    # Lịch sử nến và cooldown trong Mongo gắn với checkpoint: xử lý lại từ đầu (checkpoint mới)
    # hoặc nhiều người dùng chung Mongo thì dùng tiền tố khác để trạng thái cũ không ảnh hưởng.
    state_prefix: str = "speed"
    checkpoint_dir: str = "./checkpoints/speed_layer"
    trigger_interval: str = "5 seconds"
    watermark_delay: str = "10 seconds"
    spike_history_bars: int = 60
    spike_min_history: int = 20
    spike_z_threshold: float = 3.0
    # Hướng của đột biến khối lượng: mua khi tỷ lệ mua chủ động >= spike_buy_ratio và giá tăng,
    # bán khi <= spike_sell_ratio và giá giảm (đặc tả mục 5.1).
    spike_buy_ratio: float = 0.6
    spike_sell_ratio: float = 0.4
    whale_default_quote: float = 500_000.0
    whale_thresholds: dict = field(default_factory=dict)
    alert_cooldown_seconds: int = 300
    # Thư mục mô hình của batch layer ({dir}/{tên}/{phiên bản}/, xem ml.py); trống thì không chấm điểm.
    ml_model_dir: str | None = None
    ml_reload_seconds: int = 300
    ml_score_threshold: float = 0.8
    # Cổng HTTP phục vụ /metrics cho Prometheus (Grafana nội bộ, đặc tả mục 10.3); 0 để tắt.
    metrics_port: int = 9108

    @classmethod
    def from_env(cls):
        """Tạo cấu hình từ biến môi trường; biến không đặt thì dùng giá trị mặc định.

        WHALE_THRESHOLDS là JSON dạng {"BTCUSDT": 1000000}, đơn vị là đồng định giá (USDT).
        Ném ValueError nếu giá trị số hoặc JSON không hợp lệ.
        """
        defaults = cls()
        thresholds_raw = _env("WHALE_THRESHOLDS", "{}")
        try:
            thresholds = {
                str(symbol).upper(): float(value)
                for symbol, value in json.loads(thresholds_raw).items()
            }
        except (ValueError, AttributeError) as error:
            raise ValueError(f"WHALE_THRESHOLDS không phải JSON object hợp lệ: {error}") from error

        settings = cls(
            kafka_bootstrap=_env("KAFKA_BOOTSTRAP_SERVERS", defaults.kafka_bootstrap),
            input_topic=_env("SPEED_INPUT_TOPIC", defaults.input_topic),
            metrics_topic=_env("SPEED_METRICS_TOPIC", defaults.metrics_topic),
            alerts_topic=_env("SPEED_ALERTS_TOPIC", defaults.alerts_topic),
            bars_topic=_env("SPEED_BARS_TOPIC", defaults.bars_topic),
            starting_offsets=_env("STARTING_OFFSETS", defaults.starting_offsets),
            mongo_uri=_env("MONGO_URI", defaults.mongo_uri),
            mongo_db=_env("MONGO_DB", defaults.mongo_db),
            state_prefix=_env("STATE_PREFIX", defaults.state_prefix),
            checkpoint_dir=_env("CHECKPOINT_DIR", defaults.checkpoint_dir),
            trigger_interval=_env("TRIGGER_INTERVAL", defaults.trigger_interval),
            watermark_delay=_env("WATERMARK_DELAY", defaults.watermark_delay),
            spike_history_bars=int(_env("SPIKE_HISTORY_BARS", defaults.spike_history_bars)),
            spike_min_history=int(_env("SPIKE_MIN_HISTORY", defaults.spike_min_history)),
            spike_z_threshold=float(_env("SPIKE_Z_THRESHOLD", defaults.spike_z_threshold)),
            spike_buy_ratio=float(_env("SPIKE_BUY_RATIO", defaults.spike_buy_ratio)),
            spike_sell_ratio=float(_env("SPIKE_SELL_RATIO", defaults.spike_sell_ratio)),
            whale_default_quote=float(_env("WHALE_DEFAULT_QUOTE", defaults.whale_default_quote)),
            whale_thresholds=thresholds,
            alert_cooldown_seconds=int(_env("ALERT_COOLDOWN_SECONDS", defaults.alert_cooldown_seconds)),
            ml_model_dir=_env("ML_MODEL_DIR", None),
            ml_reload_seconds=int(_env("ML_RELOAD_SECONDS", defaults.ml_reload_seconds)),
            ml_score_threshold=float(_env("ML_SCORE_THRESHOLD", defaults.ml_score_threshold)),
            metrics_port=int(_env("METRICS_PORT", defaults.metrics_port)),
        )
        if settings.spike_min_history < 2 or settings.spike_history_bars < settings.spike_min_history:
            raise ValueError("Cần 2 <= SPIKE_MIN_HISTORY <= SPIKE_HISTORY_BARS")
        if not 0 <= settings.spike_sell_ratio < settings.spike_buy_ratio <= 1:
            raise ValueError("Cần 0 <= SPIKE_SELL_RATIO < SPIKE_BUY_RATIO <= 1")
        return settings
