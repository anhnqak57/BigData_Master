# Speed Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây speed layer đọc giao dịch Binance từ Kafka, tính chỉ số cửa sổ, phát hiện cá voi và đột biến, chống spam bằng Redis, ghi chỉ số và cảnh báo ra Kafka.

**Architecture:** Một job PySpark Structured Streaming chạy ba query trên cùng luồng đã chuẩn hóa: Q1 chỉ số (`update`), Q2 nến đã chốt (`append` + `foreachBatch` + lịch sử Redis + mô hình tùy chọn), Q3 cá voi (`append` + `foreachBatch`). Logic phát hiện và cooldown là Python thuần, kiểm thử độc lập với Spark.

**Tech Stack:** Python 3.12, PySpark 4.3.0, spark-sql-kafka-0-10_2.13:4.3.0, Java 17, redis-py ≥ 5, kafka-python ≥ 2.0.3 (producer giả lập), pytest.

**Spec:** `docs/superpowers/specs/2026-12-18-speed-layer-design.md`

## Global Constraints

- Mã nằm trong `speed_layer/`, test trong `tests/speed_layer/`. Comment và docstring tiếng Việt theo `rules/code-comments.md`.
- Mọi cấu hình đọc từ biến môi trường, có giá trị mặc định ghi trong spec: `SPIKE_HISTORY_BARS=60`, `SPIKE_MIN_HISTORY=20`, `SPIKE_Z_THRESHOLD=3.0`, `WHALE_DEFAULT_QUOTE=500000`, `ALERT_COOLDOWN_SECONDS=300`, `ML_SCORE_THRESHOLD=0.8`.
- Topic: vào `crypto_trades`; ra `crypto_speed_metrics`, `crypto_speed_alerts`.
- Mọi thời gian theo UTC, mili giây epoch trong id; logic phát hiện chỉ dùng thời gian sự kiện.
- Không commit khi chưa được người dùng cho phép (quy tắc repo). Bước "Commit" của từng task được gom lại cuối, chờ người dùng.

## Review Focus

1. Producer gửi trùng một giao dịch (cùng `symbol`, `trade_id`) → chỉ tính một lần trong chỉ số. Test: `test_dedup_drops_duplicate_trade` (Task 1).
2. Spark chạy lại cùng micro-batch sau sự cố → không mất cảnh báo, không sinh `alert_id` mới, lịch sử nến không nhân đôi. Test: `test_gate_allows_replay_of_same_alert`, `test_history_add_is_idempotent` (Task 3, 4).
3. Message rác (JSON hỏng, thiếu trường, giá âm, sự kiện không phải trade) → bị loại, job không dừng. Test: `test_parse_drops_invalid_records` (Task 1).
4. Cặp mới chưa đủ lịch sử hoặc thị trường đứng yên (độ lệch chuẩn = 0) → không báo động giả, không chia cho 0. Test: `test_no_alert_without_enough_history`, `test_flat_history_is_skipped` (Task 3).
5. Nhiều cảnh báo cùng loại cùng cặp trong một batch → chỉ phát cái đầu tiên theo thời gian sự kiện. Test: `test_gate_orders_alerts_in_batch` (Task 4).

---

### Task 1: Cấu hình và chuẩn hóa luồng giao dịch

**Files:**
- Create: `speed_layer/__init__.py`, `speed_layer/config.py`, `speed_layer/ingest.py`, `speed_layer/requirements.txt`
- Test: `tests/speed_layer/conftest.py`, `tests/speed_layer/test_ingest.py`

**Interfaces:**
- Produces: `Settings.from_env() -> Settings` (dataclass frozen, các trường trong spec mục 6 và Global Constraints, thêm `kafka_bootstrap`, `redis_url`, `checkpoint_dir`, `starting_offsets="latest"`, `watermark_delay="10 seconds"`, `trigger_interval="5 seconds"`, `whale_thresholds: dict[str, float]`, `ml_model_path: str | None`).
- Produces: `parse_trades(raw: DataFrame) -> DataFrame` — `raw` có cột `value` (binary hoặc string); trả về cột `symbol: string, trade_id: long, price: double, quantity: double, quote_quantity: double, buyer_is_maker: boolean, trade_time: timestamp`.
- Produces: `deduplicate(trades: DataFrame, watermark_delay: str) -> DataFrame` — `withWatermark("trade_time")` rồi `dropDuplicatesWithinWatermark(["symbol","trade_id"])`.
- Fixture `spark` (session `local[2]`, `spark.sql.session.timeZone=UTC`, scope session).

- [ ] **Step 1: Viết test**
  - `test_parse_envelope_trade`: envelope có `payload_json` của trade BTCUSDT `p="100.5" q="2" T=1797387180123 m=true t=7` → một dòng `price=100.5, quantity=2.0, quote_quantity=201.0, buyer_is_maker=True, trade_id=7`, `trade_time` = `2026-12-17 ...` đúng mili giây.
  - `test_parse_raw_binance_trade`: message là payload Binance trực tiếp (không envelope) → cũng parse được.
  - `test_parse_drops_invalid_records`: các message `"not json"`, thiếu `p`, `p="-1"`, `q="0"`, `e="kline"` → 0 dòng.
  - `test_dedup_drops_duplicate_trade`: hai message cùng `symbol,trade_id` → batch DataFrame sau `deduplicate` còn 1 dòng (với DataFrame tĩnh, `dropDuplicatesWithinWatermark` hoạt động như `dropDuplicates`).
- [ ] **Step 2: Chạy `pytest tests/speed_layer/test_ingest.py -v`** — Expected: FAIL (module chưa có).
- [ ] **Step 3: Cài đặt** `config.py`, `ingest.py`. Parse bằng `from_json` với schema envelope; `payload = coalesce(payload_json, value)`; parse payload với schema trade (`e,s,t,p,q,T,m` là string/long/boolean), cast giá về double, lọc null và không dương, lọc `e` khác null và khác `trade`.
- [ ] **Step 4: Chạy lại test** — Expected: PASS.

### Task 2: Chỉ số theo cửa sổ

**Files:**
- Create: `speed_layer/metrics.py`
- Test: `tests/speed_layer/test_metrics.py`

**Interfaces:**
- Consumes: DataFrame cột của `parse_trades`.
- Produces: `window_metrics(trades: DataFrame, window: str, slide: str | None, label: str) -> DataFrame` với cột trong spec mục 7 (`id, symbol, window, window_start, window_end, open, high, low, close, base_volume, quote_volume, trade_count, vwap, taker_buy_base_volume, taker_buy_ratio`). `id = symbol|label|window_start_ms`.
- Produces: `to_kafka_records(df: DataFrame, key_col: str = "symbol") -> DataFrame` (cột `key`, `value` string JSON; thêm `computed_at`).

- [ ] **Step 1: Viết test** `test_tumbling_1m_metrics`: 4 giao dịch BTCUSDT trong cùng phút (giá 100@q1 m=false, 110@q1 m=true, 90@q2 m=false, 105@q1 m=true; trade_id 1..4) → `open=100, high=110, low=90, close=105, base_volume=5, quote_volume=495, vwap=99.0, trade_count=4, taker_buy_base_volume=3, taker_buy_ratio=0.6`. `test_sliding_5m_assigns_trade_to_5_windows`: 1 giao dịch → 5 dòng với `window="5m"`. `test_kafka_record_shape`: `value` parse được JSON, có `id`.
- [ ] **Step 2: Chạy test** — FAIL.
- [ ] **Step 3: Cài đặt** bằng `F.window`, `F.min_by/max_by(price, trade_id)` cho open/close.
- [ ] **Step 4: Chạy test** — PASS.

### Task 3: Phát hiện đột biến và lịch sử nến

**Files:**
- Create: `speed_layer/anomaly.py`
- Test: `tests/speed_layer/test_anomaly.py`, fixture `redis_client` trong `conftest.py` (khởi động `redis-server` cục bộ trên cổng ngẫu nhiên, bỏ qua test nếu không có binary).

**Interfaces:**
- Produces: `BarStats(window_start_ms: int, log_quote_volume: float, return_pct: float)`.
- Produces: `spike_alerts(bar: dict, history: list[BarStats], z_threshold: float, min_history: int) -> tuple[list[dict], dict]` — trả về (danh sách alert dict theo spec mục 7, dict đặc trưng `{"volume_z","return_z","return_pct","log_quote_volume"}`; z = None khi không đủ dữ liệu). `bar` có khóa `symbol, window_start (datetime UTC), open, close, quote_volume, trade_count, taker_buy_ratio`.
- Produces: `RedisBarHistory(client, max_bars: int)` với `recent(symbol: str, before_ms: int) -> list[BarStats]` và `add(symbol: str, stats: BarStats) -> None`.
- Produces: `make_alert(alert_type, symbol, event_time: datetime, key: str|int, severity, direction, metrics: dict, message: str) -> dict` (`alert_id = f"{alert_type}|{symbol}|{key}"`) — đặt trong `speed_layer/alerts.py` (tạo ở task này).

- [ ] **Step 1: Viết test**
  - `test_volume_spike_detected`: 30 nến lịch sử quote_volume dao động quanh 1000, nến mới 50 000 → có alert `VOLUME_SPIKE`, `metrics.volume_z >= 3`.
  - `test_price_spike_direction`: lịch sử return ±0.05 %, nến mới return +3 % → `PRICE_SPIKE`, `direction="up"`.
  - `test_no_alert_without_enough_history`: 19 nến → không alert, `volume_z is None`.
  - `test_flat_history_is_skipped`: 30 nến giống hệt nhau → không alert, không lỗi.
  - `test_history_add_is_idempotent` (Redis): `add` cùng nến hai lần → `recent` trả một phần tử; `recent(before_ms)` không trả nến có `window_start_ms >= before_ms`; giữ tối đa `max_bars`.
- [ ] **Step 2: Chạy test** — FAIL.
- [ ] **Step 3: Cài đặt.** z-score dùng độ lệch chuẩn tổng thể của lịch sử; std < 1e-12 → None. Severity: `high` khi |z| ≥ 2 × ngưỡng, ngược lại `medium`. Sorted set `speed:bars:{symbol}`, member `f"{ms}:{log_vol:.10f}:{ret:.10f}"`, sau khi thêm xóa phần tử cũ để còn `max_bars`.
- [ ] **Step 4: Chạy test** — PASS.

### Task 4: Cooldown cảnh báo

**Files:**
- Modify: `speed_layer/alerts.py`
- Test: `tests/speed_layer/test_alerts.py`

**Interfaces:**
- Produces: `CooldownGate(client, cooldown_seconds: int)` với `filter(alerts: list[dict]) -> list[dict]` — sắp xếp theo `event_time`, gọi Lua nguyên tử cho từng alert, trả các alert được phát.

- [ ] **Step 1: Viết test**
  - `test_gate_suppresses_within_cooldown`: hai alert WHALE BTCUSDT cách 60 s, cooldown 300 → phát 1.
  - `test_gate_allows_after_cooldown`: cách 301 s → phát 2.
  - `test_gate_allows_replay_of_same_alert`: gọi `filter` hai lần với cùng alert → cả hai lần đều phát.
  - `test_gate_orders_alerts_in_batch`: truyền [alert t=+60 s, alert t=0] → chỉ alert t=0 được phát.
  - `test_gate_separates_types_and_symbols`: WHALE BTC, WHALE ETH, VOLUME_SPIKE BTC cùng lúc → phát cả 3.
- [ ] **Step 2: Chạy test** — FAIL.
- [ ] **Step 3: Cài đặt** Lua: đọc khóa `speed:cooldown:{symbol}:{type}` dạng `"{ms}|{alert_id}"`; phát nếu khóa trống, cùng `alert_id`, hoặc `new_ms - last_ms >= cooldown_ms`; khi phát thì `SET` kèm `EX = max(cooldown*2, 3600)` để dọn khóa.
- [ ] **Step 4: Chạy test** — PASS.

### Task 5: Điểm gắn mô hình MLlib

**Files:**
- Create: `speed_layer/ml.py`
- Test: `tests/speed_layer/test_ml.py`

**Interfaces:**
- Produces: `FEATURE_COLUMNS = ["return_pct","log_quote_volume","volume_z","return_z","trade_count","taker_buy_ratio"]`.
- Produces: `ModelScorer.load(path: str | None, threshold: float) -> ModelScorer | None`; `ModelScorer.score(spark, rows: list[dict]) -> list[dict]` trả alert `ML_PUMP_DUMP` cho dòng có xác suất lớp 1 ≥ ngưỡng; dòng có đặc trưng None được bỏ qua.

- [ ] **Step 1: Viết test** `test_scorer_none_without_path`; `test_scorer_flags_high_probability`: huấn luyện `Pipeline([VectorAssembler(FEATURE_COLUMNS), LogisticRegression])` trên dữ liệu tổng hợp (volume_z lớn → nhãn 1), lưu vào `tmp_path`, nạp lại, chấm 2 dòng (volume_z=10 và 0) → đúng 1 alert, `metrics.ml_score >= 0.8`.
- [ ] **Step 2–4:** chạy FAIL → cài đặt → PASS.

### Task 6: Job streaming và ghi Kafka

**Files:**
- Create: `speed_layer/sinks.py`, `speed_layer/job.py`, `speed_layer/__main__.py`
- Test: `tests/speed_layer/test_job_batches.py`

**Interfaces:**
- Consumes: mọi interface Task 1–5.
- Produces: `write_alerts(spark, alerts: list[dict], settings) -> None` (ghi batch vào `crypto_speed_alerts`, key = symbol, value = JSON).
- Produces: `BarsProcessor(settings, redis_client, scorer, sink)` callable `(batch_df, batch_id)`; `WhalesProcessor(settings, gate, sink)` callable `(batch_df, batch_id)` (đầu vào là `whale_orders(trades, settings)`: gộp lần khớp cùng `(symbol, trade_time, buyer_is_maker)` rồi lọc theo ngưỡng); `sink` là callable `(spark, alerts)` để test thay bằng list.
- Produces: `build_queries(spark, settings) -> list[StreamingQuery]`; `main()` chạy `python -m speed_layer`.

- [ ] **Step 1: Viết test** dùng DataFrame tĩnh làm `batch_df`: `test_bars_processor_emits_spike_after_history` (21 nến bình thường + 1 nến khối lượng lớn → sink nhận 1 `VOLUME_SPIKE`; gọi lại cùng batch → sink nhận lại đúng `alert_id` đó); `test_whales_processor_threshold_and_cooldown` (3 giao dịch ≥ ngưỡng trong 10 s → 1 alert; giao dịch dưới ngưỡng bị bỏ).
- [ ] **Step 2–4:** FAIL → cài đặt → PASS. Q1 ghi thẳng `writeStream.format("kafka")`, `outputMode("update")`; Q2/Q3 `foreachBatch`. Checkpoint `{checkpoint_dir}/{metrics|bars|whales}`.

### Task 7: Producer giả lập, kiểm thử đầu-cuối, tài liệu

**Files:**
- Create: `speed_layer/tools/__init__.py`, `speed_layer/tools/synthetic_trades.py`, `speed_layer/README.md`

**Interfaces:**
- Produces: `python -m speed_layer.tools.synthetic_trades --bootstrap localhost:9092 --symbols BTCUSDT ETHUSDT --minutes 30 --spike-minute 25 --whale-every 300 --duplicate-rate 0.05` — ghi envelope giống crawl layer, thời gian sự kiện bắt đầu từ `now - minutes`, có nến đột biến và giao dịch cá voi, có bản ghi trùng.

- [ ] **Step 1:** Khởi động Kafka (KRaft) và Redis cục bộ, tạo 3 topic.
- [ ] **Step 2:** Chạy producer giả lập, chạy job với `STARTING_OFFSETS=earliest`. Expected: `crypto_speed_metrics` có nến 1m/5m khớp số liệu giả lập; `crypto_speed_alerts` có `VOLUME_SPIKE` ở phút đột biến và `WHALE` bị giới hạn theo cooldown.
- [ ] **Step 3:** Dừng job, gửi lại đúng các message cũ, chạy lại từ checkpoint. Expected: không có `alert_id` mới, chỉ số không đổi.
- [ ] **Step 4:** Chạy producer WebSocket thật của crawl layer vài phút. Expected: chỉ số 1m của BTCUSDT khớp nến REST cùng phút của Binance (sai khác chỉ ở nến đang chạy).
- [ ] **Step 5:** Viết README (cách chạy, biến môi trường, định dạng đầu ra, giới hạn).
