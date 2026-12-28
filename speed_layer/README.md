# Speed Layer

Xử lý luồng giao dịch Binance gần thời gian thực bằng Spark Structured Streaming.
Thiết kế chi tiết: [docs/superpowers/specs/2026-12-18-speed-layer-design.md](../docs/superpowers/specs/2026-12-18-speed-layer-design.md).

```text
Kafka crypto_trades ─► chuẩn hóa, watermark, khử trùng lặp
                        ├─► metrics_1m, metrics_5m ─► Kafka crypto_speed_metrics
                        ├─► bars (nến 1m đã chốt) ─► bảng chỉ số mỗi nến ─► Kafka crypto_speed_bars + Mongo speed_closed_bars
                        │                          └► z-score, hướng, kiểu + mô hình ─┐
                        └─► whales (lệnh chủ động lớn) ───────────────────────────────┴─► cooldown Mongo ─► Kafka crypto_speed_alerts + Mongo speed_alerts
```

## Yêu cầu

- Python 3.10 trở lên (image Docker dùng 3.10), Java 17 (`JAVA_HOME` trỏ tới JDK 17).
- Kafka có topic `crypto_trades` (do crawl layer ghi), `crypto_speed_metrics`, `crypto_speed_bars`,
  `crypto_speed_alerts`.
- MongoDB (dùng chung với batch layer). Speed ghi hai collection trạng thái `speed_bars`, `speed_cooldown`
  và hai collection đầu ra cho serving layer đọc: `speed_closed_bars` (giống `crypto_speed_bars`,
  `_id` = `id`) và `speed_alerts` (giống `crypto_speed_alerts`, `_id` = `alert_id`). Chạy lại batch
  ghi đè đúng document cũ. Index: `(symbol, window_start_ms giảm dần)` và `(symbol, event_time_ms giảm dần)`.
- Lần chạy đầu Spark tải connector Kafka từ Maven Central, cần mạng.

```bash
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r speed_layer/requirements.txt
```

## Chạy

```bash
export KAFKA_BOOTSTRAP_SERVERS=localhost:9092
export MONGO_URI=mongodb://localhost:27017
python -m speed_layer
```

Đầu vào là topic `crypto_trades` do crawl layer ghi (đặc tả 7.1). Speed nhận ba dạng message,
mỗi message một giao dịch: payload Binance thô của trade stream (`e, s, t, p, q, T, m`), envelope có
payload đó trong `payload_json`, hoặc bản ghi của `crawler/binance_crawler.py`
(`{"type":"trade","symbol":..,"data":{"trade_id","trade_time_ms","price","quantity","buyer_is_maker"}}`).
Crawl layer hiện mới có công cụ REST ghi file; khi đẩy Kafka chỉ cần giữ một trong ba dạng trên.
Khi chưa có luồng trực tiếp, dùng producer giả lập. Dữ liệu 30 phút có sẵn phút 21 đột biến kiểu đám đông bán
(`direction=sell`, `kind=crowd`), phút 27 đột biến kiểu lệnh lớn mua (`buy`, `large_orders`),
giao dịch cá voi và bản ghi gửi trùng:

```bash
python -m speed_layer.tools.synthetic_trades --bootstrap localhost:9092 --minutes 30
STARTING_OFFSETS=earliest python -m speed_layer
```

Xem kết quả:

```bash
kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic crypto_speed_alerts --from-beginning
```

### Chạy bằng Docker Compose

Service `speed` trong [compose.yaml](../compose.yaml) dùng chung Kafka và MongoDB với batch layer.
Image cài sẵn connector Kafka lúc build nên lúc chạy không cần tải từ Maven.

```bash
docker compose up -d --build speed trades   # trades: crawler đẩy giao dịch thật vào crypto_trades
docker compose logs -f speed
```

- Checkpoint nằm ở volume `speed`, lịch sử nến và cooldown ở collection `speed_bars`, `speed_cooldown`
  của database `crypto`. Xóa volume `speed` thì đặt `STATE_PREFIX` mới cho service.
- Mô hình đọc từ volume `models` (chỉ đọc) do batch ghi; chưa có mô hình thì speed chỉ cảnh báo theo luật.
- `SPEED_STARTING_OFFSETS=earliest` cho lần chạy đầu xử lý cả dữ liệu cũ còn trong Kafka.
- Khi topic `crypto_trades` chưa có, query đầu vào lỗi và Docker khởi động lại speed cho tới khi
  crawler gửi giao dịch đầu tiên.
- Thử nhanh không cần crawler: bơm dữ liệu giả lập vào mạng Compose.

```bash
docker run --rm --network bigdata-lambda_default -v "$PWD/speed_layer:/src/speed_layer:ro" -w /src \
  python:3.12-slim sh -c 'pip install -q kafka-python==2.2.15 && python -m speed_layer.tools.synthetic_trades --bootstrap kafka:9092'
docker compose exec kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server kafka:9092 \
  --topic crypto_speed_alerts --from-beginning
```

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:9092` | Địa chỉ Kafka |
| `SPEED_INPUT_TOPIC` | `crypto_trades` | Topic giao dịch đầu vào |
| `SPEED_METRICS_TOPIC` | `crypto_speed_metrics` | Topic chỉ số |
| `SPEED_BARS_TOPIC` | `crypto_speed_bars` | Topic bảng chỉ số của mỗi nến 1 phút đã chốt |
| `SPEED_ALERTS_TOPIC` | `crypto_speed_alerts` | Topic cảnh báo |
| `STARTING_OFFSETS` | `latest` | `earliest` để xử lý cả dữ liệu cũ; chỉ có tác dụng khi chưa có checkpoint |
| `MONGO_URI` | `mongodb://localhost:27017` | MongoDB lưu lịch sử nến và cooldown |
| `MONGO_DB` | `crypto` | Database, cùng database batch layer công bố kết quả |
| `STATE_PREFIX` | `speed` | Tiền tố collection của speed (`<prefix>_bars`, `<prefix>_cooldown`, `<prefix>_closed_bars`, `<prefix>_alerts`); đổi khi xử lý lại từ đầu hoặc khi nhiều người dùng chung Mongo |
| `CHECKPOINT_DIR` | `./checkpoints/speed_layer` | Thư mục checkpoint; xóa đi thì job chạy lại từ `STARTING_OFFSETS` (nhớ đổi `STATE_PREFIX`) |
| `TRIGGER_INTERVAL` | `5 seconds` | Chu kỳ micro-batch |
| `WATERMARK_DELAY` | `10 seconds` | Độ trễ tối đa chấp nhận của giao dịch đến muộn |
| `SPIKE_HISTORY_BARS` | `60` | Số nến 1 phút gần nhất dùng làm lịch sử |
| `SPIKE_MIN_HISTORY` | `20` | Số nến tối thiểu trước khi bắt đầu phát hiện đột biến |
| `SPIKE_Z_THRESHOLD` | `3.0` | Ngưỡng z-score cho đột biến giá/khối lượng |
| `SPIKE_BUY_RATIO` | `0.6` | Đột biến khối lượng là `buy` khi tỷ lệ mua chủ động ≥ ngưỡng này và giá tăng |
| `SPIKE_SELL_RATIO` | `0.4` | Đột biến khối lượng là `sell` khi tỷ lệ mua chủ động ≤ ngưỡng này và giá giảm; còn lại `mixed` |
| `WHALE_DEFAULT_QUOTE` | `500000` | Ngưỡng giá trị một lệnh chủ động để coi là cá voi (đơn vị đồng định giá, ví dụ USDT) |
| `WHALE_THRESHOLDS` | `{}` | Ngưỡng riêng theo cặp, JSON, ví dụ `{"BTCUSDT": 1000000}` |
| `ALERT_COOLDOWN_SECONDS` | `300` | Khoảng tối thiểu giữa hai cảnh báo cùng loại, cùng cặp (theo thời gian sự kiện) |
| `ML_MODEL_DIR` | trống | Thư mục mô hình của batch layer (xem mục Mô hình MLlib); trống thì không chấm điểm |
| `ML_RELOAD_SECONDS` | `300` | Chu kỳ kiểm tra thư mục mô hình để nạp phiên bản mới |
| `ML_SCORE_THRESHOLD` | `0.8` | Ngưỡng `anomaly_score` của M1 cho cảnh báo `ML_PUMP_DUMP` |
| `SPARK_DRIVER_MEMORY` | `1g` | Heap của driver Spark; Compose đặt `512m` (đổi qua `SPEED_DRIVER_MEMORY`) để chạy cùng Batch trên máy 8 GB |
| `METRICS_PORT` | `9108` | Cổng HTTP phục vụ `/metrics` cho Prometheus (xem mục Giám sát vận hành); `0` để tắt |
| `SPARK_SHUFFLE_PARTITIONS` | `4` | Số partition state; đổi sau khi đã chạy thì phải xóa checkpoint |

## Đầu ra

`crypto_speed_metrics`, key là symbol. Ở chế độ update, một cửa sổ được ghi nhiều lần
khi có giao dịch mới; serving layer upsert theo `id`.

```json
{"id":"BTCUSDT|1m|1797387180000","symbol":"BTCUSDT","window":"1m",
 "window_start":"2026-12-16T02:13:00.000Z","window_end":"2026-12-16T02:14:00.000Z",
 "open":44500.1,"high":44520.0,"low":44490.3,"close":44510.7,"base_volume":12.3,
 "quote_volume":547000.5,"trade_count":812,"vwap":44471.6,"taker_buy_base_volume":6.1,
 "taker_buy_quote_volume":271300.2,"taker_buy_ratio":0.496,"computed_at":"2026-12-16T02:13:41.512Z"}
```

`crypto_speed_bars`, key là symbol: một bản ghi cho **mỗi** nến 1 phút đã chốt của mỗi cặp, kể cả
nến không có cảnh báo; serving layer upsert theo `id`. Đây là đầu vào cho quy tắc người dùng và
biểu đồ. Các chỉ số so sánh là `null` khi chưa đủ `SPIKE_MIN_HISTORY` nến lịch sử (màn ghi
"đang tích lũy dữ liệu"). Các trường mô hình là `null` cho tới khi nối mô hình của batch layer.

```json
{"id":"BTCUSDT|1797387180000","symbol":"BTCUSDT","window_start":"2026-12-16T02:13:00.000+00:00",
 "window_start_ms":1797387180000,"open":44500.1,"high":44520.0,"low":44490.3,"close":44513.2,
 "base_volume":82.0,"quote_volume":3650000.0,"trade_count":812,"taker_buy_quote_volume":2628000.0,
 "taker_buy_ratio":0.72,
 "return_pct":0.03,"log_quote_volume":15.1,"history_bars":60,
 "volume_z":6.2,"return_z":0.4,"volume_ratio":6.7,"trade_count_ratio":1.3,"avg_trade_size_ratio":5.1,
 "hour_of_day":2,"quote_volume_lag_1":540000.0,"...":"lag 1..5 của quote_volume và return_pct",
 "anomaly_score":0.91,"up_prob_15m":0.57,"volume_forecast":610000.0,"volume_vs_forecast":5.98,
 "price_forecast_15m":44530.0,"price_forecast_15m_rmse":31.2,
 "model_versions":{"m1_anomaly":"2026-12-24T03-00-00","m2_up_15m":"2026-12-24T03-00-00",
                   "m4a_volume":"2026-12-24T03-00-00","m4b_price":"2026-12-24T03-00-00"},
 "computed_at":"2026-12-16T02:14:12.301+00:00"}
```

`crypto_speed_alerts`, key là symbol. `alert_type` là `WHALE`, `VOLUME_SPIKE`, `PRICE_SPIKE`
hoặc `ML_PUMP_DUMP`. `alert_id` cố định cho cùng một sự kiện: Spark chạy lại batch có thể
ghi lại cảnh báo, serving layer upsert theo `alert_id` để không bị trùng.
`VOLUME_SPIKE` có hướng `direction` (`buy`, `sell`, `mixed`) và kiểu `kind` (`large_orders`
khi khối lượng tăng chủ yếu do lệnh to hơn, `crowd` khi do nhiều lệnh hơn); `metrics` là bảng chỉ số
của nến đó.

```json
{"alert_id":"VOLUME_SPIKE|BTCUSDT|1797387180000","alert_type":"VOLUME_SPIKE",
 "symbol":"BTCUSDT","event_time":"2026-12-16T02:13:00.000+00:00","event_time_ms":1797387180000,
 "severity":"high","direction":"buy","kind":"large_orders",
 "metrics":{"volume_z":6.2,"return_z":0.4,"volume_ratio":6.7,"trade_count_ratio":1.3,
            "avg_trade_size_ratio":5.1,"return_pct":0.03,"log_quote_volume":15.1,"history_bars":60,
            "open":44500.1,"close":44513.2,"quote_volume":3650000.0,"trade_count":812,
            "taker_buy_ratio":0.72},
 "message":"BTCUSDT: khối lượng nến 1 phút gấp 6.7 lần mức thường (z = 6.2), hướng mua, kiểu lệnh lớn",
 "detected_at":"2026-12-16T02:14:12.301+00:00"}
```

Cảnh báo `WHALE` xét theo **lệnh chủ động**, không theo từng lần khớp: Binance tách một lệnh lớn
thành nhiều lần khớp cùng mili giây, nên speed layer gộp các lần khớp cùng `(symbol, T, m)`.
`metrics` có `quote_quantity`, `quantity`, `fills` (số lần khớp), `vwap`, `first_price`,
`last_price`, `threshold`. Cảnh báo cá voi phát sau khoảng `WATERMARK_DELAY`.

## Mô hình MLlib (tùy chọn)

Batch layer huấn luyện, Speed chấm điểm trên mỗi nến đã chốt (đặc tả chương 9). Đặt `ML_MODEL_DIR`
để bật; thiếu mô hình nào thì trường của mô hình đó là `null`, các phần khác chạy bình thường.

Hợp đồng với batch layer:

| | |
| --- | --- |
| Bố cục | `{ML_MODEL_DIR}/{tên}/{phiên bản}/model/` là `PipelineModel` đã `save()`; `{...}/{phiên bản}/meta.json` ghi **sau cùng**, gồm `trained_at` và `metrics` (M4b cần `metrics.rmse` để hiện dải sai số). Speed chỉ nạp phiên bản lớn nhất có `meta.json`, nên không bao giờ nạp mô hình đang ghi dở |
| Phiên bản | Chuỗi sắp xếp được theo thời gian, ví dụ `2026-12-24T03-00-00` |
| Tên mô hình | `m1_anomaly` → `anomaly_score`; `m2_up_15m` → `up_prob_15m`; `m4a_volume` → `volume_forecast` (và `volume_vs_forecast = quote_volume / volume_forecast`); `m4b_price` → `price_forecast_15m` |
| Đầu vào | DataFrame có đủ cột double trong `speed_layer.ml.FEATURE_COLUMNS`: bảng chỉ số của nến, `hour_of_day` (UTC), `quote_volume_lag_1..5`, `return_pct_lag_1..5`. `VectorAssembler` trong pipeline tự chọn cột cần dùng; không được dùng cột ngoài danh sách |
| Đầu ra | M1, M2: cột `probability` (phần tử thứ 2 là xác suất lớp dương), hoặc trực tiếp cột `anomaly_score` nếu dùng Isolation Forest của thư viện ngoài. M4a, M4b: cột `prediction` |
| Nạp lại | Mỗi `ML_RELOAD_SECONDS` Speed quét thư mục; có phiên bản mới thì dùng từ batch kế tiếp. Mỗi bản ghi nến ghi `model_versions` đã chấm nó |
| Mô hình lỗi | Mô hình không nạp được hoặc chấm điểm lỗi (ví dụ thiếu cột) thì Speed ghi lỗi vào log, để trống trường mô hình và vẫn phát cảnh báo theo luật; thử nạp lại ở chu kỳ kế tiếp. Cảnh báo theo luật không phụ thuộc batch layer |

Chưa có mô hình thật thì tạo bốn mô hình mẫu đúng hợp đồng để kiểm đường chấm điểm đầu cuối
(mô hình học quy luật đơn giản trên dữ liệu ngẫu nhiên, không dùng cho người dùng cuối):

```bash
python -m speed_layer.tools.sample_models ./models
ML_MODEL_DIR=./models python -m speed_layer
```

M4a dự báo khối lượng của chính nến vừa chốt từ các nến trước (lag) và giờ trong ngày, nên
`volume_vs_forecast` có ngay khi nến đóng mà không cần giữ trạng thái giữa hai nến.
Nến chưa đủ 20 nến lịch sử không được chấm (thiếu z-score).

## Giám sát vận hành

Speed phục vụ số liệu vận hành theo định dạng Prometheus tại `http://<máy chạy>:9108/metrics`
(đặc tả mục 10.3, Grafana nội bộ D10). Không cần thư viện ngoài. Prometheus kéo endpoint này,
Grafana đọc Prometheus:

```yaml
scrape_configs:
  - job_name: speed-layer
    static_configs:
      - targets: ["host.docker.internal:9108"]  # hoặc địa chỉ máy chạy speed layer
```

| Số liệu | Kiểu | Nhãn | Ý nghĩa và cách dùng trên Grafana |
| --- | --- | --- | --- |
| `speed_batch_duration_seconds` | gauge | `query` | Thời gian xử lý micro-batch gần nhất; cảnh báo khi vượt `TRIGGER_INTERVAL` (5 giây) |
| `speed_input_rows_per_second` | gauge | `query` | Số dòng vào mỗi giây |
| `speed_batch_input_rows` | gauge | `query` | Số dòng vào của micro-batch gần nhất |
| `speed_latest_bar_start_seconds` | gauge | `symbol` | Mốc mở của nến mới nhất đã chốt. Tuổi nến: `time() - speed_latest_bar_start_seconds - 60`; một cặp ngừng có dữ liệu khi tuổi vượt 180 giây (kịch bản AT-14) |
| `speed_alerts_total` | counter | `alert_type` | Cảnh báo mỗi giờ theo loại: `increase(speed_alerts_total[1h])` |
| `speed_alert_latency_seconds` | summary | `alert_type` | Độ trễ từ lúc nến đóng (hoặc lệnh khớp) tới lúc phát cảnh báo. Trung bình: `rate(..._sum[5m]) / rate(..._count[5m])`; mục tiêu nghiệm thu là dưới 60 giây tính tới màn hình |

Số liệu micro-batch lấy từ `StreamingQueryListener` của Spark; mốc nến và cảnh báo ghi trong
`foreachBatch`. Speed xuất giá trị thô để Grafana tự tính tuổi và tốc độ: nếu Speed treo,
`time()` của Grafana vẫn chạy nên tuổi nến vẫn tăng và cảnh báo vận hành vẫn kêu.
Khi xử lý lại dữ liệu cũ, độ trễ cảnh báo đo được rất lớn vì sự kiện đã qua lâu; đó là số thật.

Để đo độ trễ thật khi chưa có crawl layer, bơm dữ liệu giả lập theo thời gian thực (mỗi giao
dịch gửi đúng lúc `event_time` của nó) và rút ngắn lịch sử cần có để demo không mất 30 phút:

```bash
SPIKE_MIN_HISTORY=3 ALERT_COOLDOWN_SECONDS=60 python -m speed_layer
python -m speed_layer.tools.synthetic_trades --minutes 8 --crowd-minute 4 --spike-minute 6 --realtime
curl -s localhost:9108/metrics | grep speed_alert_latency
```

Đo hai lần (2026-12-25 và 26) trên máy phát triển với cấu hình trên: `VOLUME_SPIKE` và `PRICE_SPIKE`
phát sau khi nến đóng 16 đến 22 giây, `WHALE` phát sau lệnh khớp 19 đến 20 giây (`WATERMARK_DELAY` 10 giây, chờ
batch kế tiếp đẩy watermark, `TRIGGER_INTERVAL` 5 giây), mỗi micro-batch dưới 0,5 giây. Lưu ý
watermark chỉ tiến khi có giao dịch mới: cặp ngừng giao dịch thì nến cuối của nó không chốt cho
tới khi có giao dịch tiếp theo.

## Kiểm thử

```bash
pytest tests/speed_layer -v
```

Test cần `mongod` trong `PATH` (tự khởi động trên cổng ngẫu nhiên) và Java 17.
`test_streaming.py` chạy các query trên luồng streaming thật với nguồn file thay cho Kafka.

## Giới hạn

- Cảnh báo đột biến có độ trễ khoảng 1 phút cộng `WATERMARK_DELAY`, vì chỉ xét nến đã chốt.
- Ngưỡng cá voi và z-score mặc định chưa được tinh chỉnh trên dữ liệu dài ngày. Trong khoảng
  10 phút chạy thử với dữ liệu thật, lệnh chủ động lớn nhất khoảng 141 000 USDT.
- Giao dịch đến muộn hơn `WATERMARK_DELAY` bị bỏ qua trong chỉ số và cảnh báo.
- Bản ghi lỗi bị loại mà không đếm: JSON hỏng, thiếu trường, giá/khối lượng không dương hoặc
  `NaN`/`Infinity`, thời điểm khớp ngoài 2017–2100 hoặc đi trước timestamp Kafka hơn 5 phút.
- Khi xóa checkpoint để xử lý lại, trạng thái Mongo cũ (lịch sử nến, cooldown) vẫn còn; dùng
  `STATE_PREFIX` mới để kết quả không bị ảnh hưởng. Bản trước 2026-12-28 lưu trạng thái trong Redis,
  không chuyển sang; lịch sử nến tự đầy lại sau `SPIKE_HISTORY_BARS` phút.
- Cảnh báo được ghi ít nhất một lần (at-least-once); tránh trùng dựa vào `alert_id`.
- Chưa có luồng tin tức; định dạng cần có ghi trong tài liệu thiết kế.
