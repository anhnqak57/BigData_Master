# Thiết kế Speed Layer

Ngày: 2026-12-18 · Phạm vi: speed layer trong kiến trúc Lambda của project BigData_Master.

## 1. Mục tiêu và lý do

Đề bài yêu cầu kiến trúc Lambda gồm batch layer và speed layer, với hai bài toán gợi ý:
phân tích xu hướng và phát hiện sự kiện bất thường. Speed layer xử lý luồng giao dịch
Binance gần thời gian thực để:

1. Tính chỉ số thị trường theo cửa sổ thời gian (phục vụ bài toán xu hướng).
2. Phát hiện giao dịch cá voi và đột biến giá/khối lượng (phục vụ bài toán bất thường).
3. Chống spam cảnh báo và đẩy kết quả sang serving layer.

## 2. Mục tiêu, ngoài phạm vi và điều cần tránh

**Mục tiêu (5 bước theo thứ tự)**

1. Đọc luồng giao dịch từ Kafka, lọc bản ghi lỗi, chuẩn hóa schema, gắn watermark, khử trùng lặp.
2. Tổng hợp OHLC, khối lượng, VWAP, tỷ lệ mua chủ động theo cửa sổ 1 phút và 5 phút trượt 1 phút.
3. Cảnh báo cá voi (ngưỡng giá trị giao dịch) và đột biến giá/khối lượng (z-score so với lịch sử gần).
4. Lọc cảnh báo lặp bằng MongoDB (cooldown theo thời gian sự kiện) và ghi chỉ số, cảnh báo ra Kafka.
5. Điểm gắn mô hình Spark MLlib (tùy chọn): có đường dẫn mô hình thì chấm điểm, không có thì bỏ qua.

**Ngoài phạm vi**

- Thu thập dữ liệu (crawl layer), batch layer, huấn luyện mô hình, dashboard.
- Luồng tin tức: chưa có nguồn. Chỉ ghi lại định dạng cần có (mục 9).
- Ghi trực tiếp vào cơ sở dữ liệu serving: từ 2026-12-28 speed ghi thêm vào MongoDB (mục 8).

**Điều cần tránh** (dù chạy được vẫn coi là hỏng)

- Một sự kiện bị đếm hai lần khi producer gửi trùng hoặc Spark chạy lại micro-batch.
- Cảnh báo lặp liên tục cho cùng một hiện tượng.
- Mất cảnh báo khi Spark khởi động lại giữa chừng.
- Logic phát hiện phụ thuộc thời gian máy (wall clock), khiến chạy lại dữ liệu cũ cho kết quả khác.

## 3. Ràng buộc

- Công nghệ theo kế hoạch: PySpark Structured Streaming, Spark MLlib, Kafka. Trạng thái (lịch sử nến,
  cooldown) ban đầu đặt ở Redis; từ 2026-12-28 chuyển sang MongoDB để dùng chung kho với batch layer.
- PySpark 4.3.0 (bản mới nhất), cần Python ≥ 3.11 và Java 17. Kafka connector `org.apache.spark:spark-sql-kafka-0-10_2.13:4.3.0`.
- Đầu vào là topic `crypto_trades` do crawl layer (repo tham khảo `BigDataProcessing_HUST`,
  `crawl_layer/websocket/binance_realtime.py`) ghi ra.
- Repo nhóm chưa có hạ tầng chung. Mọi địa chỉ Kafka/MongoDB, tên topic, ngưỡng đặt qua biến môi trường.

## 4. Hợp đồng dữ liệu đầu vào

Mỗi message trong `crypto_trades` là JSON theo envelope của crawl layer:

```json
{
  "event_id": "binance:trade:BTCUSDT:5123456789",
  "source": "binance",
  "event_type": "trade",
  "symbol": "BTCUSDT",
  "event_time": "2026-12-18T03:00:00.123000+00:00",
  "ingested_at": "2026-12-18T03:00:00.200000+00:00",
  "schema_version": 1,
  "payload_json": "{\"e\":\"trade\",\"E\":...,\"s\":\"BTCUSDT\",\"t\":5123456789,\"p\":\"44500.10\",\"q\":\"0.012\",\"T\":...,\"m\":true,\"M\":true}"
}
```

Speed layer đọc trường giao dịch từ `payload_json` (dữ liệu gốc của Binance).
Để không phụ thuộc chặt vào envelope, nếu message không có `payload_json`, chính message
được coi là payload gốc của Binance (producer cũ ghi thẳng dữ liệu Binance).

| Trường Binance | Ý nghĩa | Cột sau chuẩn hóa |
| --- | --- | --- |
| `s` | cặp giao dịch | `symbol` |
| `t` | mã giao dịch, tăng dần theo từng cặp | `trade_id` |
| `p`, `q` | giá, khối lượng (chuỗi số) | `price`, `quantity` (double) |
| `T` | thời điểm khớp lệnh, mili giây UTC | `trade_time` (timestamp, thời gian sự kiện) |
| `m` | true nếu bên mua là maker, tức bên **bán** chủ động | `buyer_is_maker` |

Bản ghi bị loại (không làm dừng job, hiện chưa đếm riêng) khi: không parse được JSON, `e` khác
`trade` (nếu có), thiếu `s`/`t`/`p`/`q`/`T`/`m`, giá hoặc khối lượng không dương hoặc không hữu hạn
(`NaN`, `Infinity`, tràn số), `T` ngoài khoảng 2017-01-01 đến 2100-01-01, hoặc `T` đi trước timestamp
Kafka của message hơn 5 phút. Kiểm tra `T` là bắt buộc: một giá trị micro giây hay hỏng sẽ đẩy
watermark tới tương lai xa, mọi giao dịch sau đó bị bỏ như dữ liệu muộn, và watermark lưu trong
checkpoint nên lỗi không tự hết.

## 5. Các phương án đã cân nhắc

**Phát hiện đột biến cần so nến hiện tại với lịch sử nhiều nến trước** — đây là phần có trạng thái
khó nhất. Ba phương án:

| Phương án | Cách làm | Đánh đổi |
| --- | --- | --- |
| A. `transformWithStateInPandas` | Giữ lịch sử nến trong state của Spark theo từng cặp | Thuần Spark, nhưng API mới, cần RocksDB state store, khó kiểm thử và khó đọc với nhóm |
| **B. Nến đã đóng + `foreachBatch` + lịch sử trong MongoDB (chọn)** | Query nến 1 phút ở chế độ `append` (chỉ phát khi nến đã chốt), mỗi batch đọc lịch sử từ Mongo, tính z-score, ghi nến mới vào lịch sử | Đơn giản, kho trạng thái ngoài Spark, idempotent khi chạy lại batch. Độ trễ cảnh báo đột biến ≈ 1 phút + watermark |
| C. Tính z-score bằng cửa sổ chồng (chained window aggregation) | Tổng hợp lần hai trên kết quả cửa sổ | Spark hạn chế chuỗi stateful operator; không biểu diễn được "N nến gần nhất" gọn gàng |

Chọn B vì dễ hiểu, dễ kiểm thử từng phần, và lượng dữ liệu đi qua driver nhỏ
(mỗi phút chỉ có một nến cho mỗi cặp).

**Nơi ghi kết quả**: chọn Kafka topic làm ranh giới với serving layer, vì nhóm chưa chốt
Elasticsearch hay MongoDB. Mọi bản ghi đầu ra có `id` cố định để serving layer upsert idempotent.

## 6. Kiến trúc

```text
Kafka crypto_trades
      │
      ▼
[1] ingest: parse JSON → lọc lỗi → chuẩn hóa → withWatermark(trade_time)
            → dropDuplicatesWithinWatermark(symbol, trade_id)
      │
      ├──► [Q1 metrics]  window 1m và 5m/1m, outputMode=update
      │        → Kafka crypto_speed_metrics (id = symbol|window|start)
      │
      ├──► [Q2 bars]     window 1m, outputMode=append (nến đã chốt)
      │        → foreachBatch: lịch sử Mongo → bảng chỉ số của mỗi nến → Kafka crypto_speed_bars
      │                        → z-score giá/khối lượng, hướng, kiểu
      │                        → (tùy chọn) mô hình MLlib chấm điểm
      │                        → cooldown Mongo → Kafka crypto_speed_alerts
      │
      └──► [Q3 whales]   gộp lần khớp cùng (symbol, T, m) → lọc ≥ ngưỡng, outputMode=append
               → foreachBatch: cooldown Mongo → Kafka crypto_speed_alerts
```

Bốn query chạy trong cùng một SparkSession, mỗi query có checkpoint riêng: Q1 tách thành
`metrics_1m` và `metrics_5m` vì Spark không cho hai phép tổng hợp streaming trong một query.

### 6.1 Chỉ số theo cửa sổ (Q1)

Theo mỗi `(symbol, window)`: `open`, `high`, `low`, `close` (open/close lấy theo `trade_id`
nhỏ nhất/lớn nhất trong cửa sổ), `base_volume`, `quote_volume`, `trade_count`,
`vwap = quote_volume / base_volume`, `taker_buy_base_volume`, `taker_buy_quote_volume`,
`taker_buy_ratio = taker_buy_quote_volume / quote_volume` (theo giá trị USDT, đặc tả 8.2).
Chế độ `update` để dashboard thấy nến đang chạy; bản ghi sau ghi đè bản ghi trước cùng `id`.

### 6.2 Đột biến giá/khối lượng (Q2)

Với mỗi nến 1 phút đã chốt của một cặp, công thức theo chương 8 của đặc tả nghiệp vụ
(`docs/product/dac-ta-nghiep-vu-v1.0.md`); batch layer dùng cùng công thức:

- Lấy tối đa `SPIKE_HISTORY_BARS` (mặc định 60) nến trước đó trong Mongo. "Mức thường" của một
  đại lượng là trung bình của nó trên các nến này. Cần ít nhất `SPIKE_MIN_HISTORY` (mặc định 20)
  nến mới tính các chỉ số so sánh; chưa đủ thì các chỉ số đó là `null`.
- `return_pct = (close - close nến liền trước) / close nến liền trước * 100` (đặc tả 8.2; nến đầu tiên của
  cặp là `null`); `volume_z` là z-score của `ln(quote_volume)` và
  `return_z` là z-score của `return_pct` so với lịch sử (độ lệch chuẩn tổng thể; bằng 0 thì `null`).
- `volume_ratio = quote_volume / mức thường`; `trade_count_ratio = trade_count / mức thường`;
  `avg_trade_size_ratio = (quote_volume / trade_count) / mức thường`.
- Bảng chỉ số trên được phát cho **mọi** nến đã chốt vào `crypto_speed_bars`
  (`id = symbol|mốc mở nến`), kể cả khi không có cảnh báo: đây là đầu vào của quy tắc người dùng
  và biểu đồ ở backend web.
- `VOLUME_SPIKE` khi `volume_z` ≥ `SPIKE_Z_THRESHOLD` (mặc định 3.0), kèm:
  - hướng `direction`: `buy` khi `taker_buy_ratio` ≥ `SPIKE_BUY_RATIO` (0.6) và `return_pct > 0`;
    `sell` khi `taker_buy_ratio` ≤ `SPIKE_SELL_RATIO` (0.4) và `return_pct < 0`; còn lại `mixed`;
  - kiểu `kind`: `large_orders` khi `avg_trade_size_ratio` ≥ `trade_count_ratio`, ngược lại `crowd`.
- `PRICE_SPIKE` khi |`return_z`| ≥ ngưỡng, kèm hướng `up`/`down`.
- Lịch sử là collection `{STATE_PREFIX}_bars`, mỗi document một nến với khóa duy nhất
  `(symbol, window_start_ms)` và các trường `quote_volume, trade_count, close, return_pct`. Ghi lại cùng nến không tạo bản trùng.
- Mỗi batch đọc lịch sử trước nến sớm nhất của batch. Chỉ sau khi xử lý xong mới xóa các nến cũ hơn
  nến cũ nhất đã đọc. Nhờ vậy khi Spark chạy lại batch (ví dụ ghi Kafka lỗi), lịch sử đọc được giống
  hệt lần đầu và kết quả không đổi. Cắt lịch sử theo thứ hạng ngay khi ghi sẽ phá tính chất này.

Dùng log khối lượng vì khối lượng lệch phải rất mạnh; z-score trên giá trị thô sẽ báo động giả nhiều.

### 6.3 Cá voi (Q3)

Binance tách một lệnh chủ động lớn thành nhiều lần khớp nhỏ, cùng thời điểm khớp `T` và cùng
bên chủ động `m`; trade stream không có mã lệnh. Đo trên dữ liệu thật (2026-12-18, khoảng
20 000 lần khớp BTCUSDT/ETHUSDT): không lần khớp nào vượt 30 000 USDT, nhưng có lệnh bán
141 000 USDT gồm 147 lần khớp. Vì vậy Q3 gộp lần khớp theo `(symbol, trade_time, buyer_is_maker)`
thành một lệnh (aggregation có watermark, chế độ `append`), rồi so tổng giá trị với ngưỡng của cặp
(`WHALE_THRESHOLDS`, JSON, ví dụ `{"BTCUSDT": 1000000}`), không có thì dùng `WHALE_DEFAULT_QUOTE`
(mặc định 500 000 USDT). `alert_id` dùng mã lần khớp nhỏ nhất của lệnh. Hai lệnh khác nhau trùng
mili giây và cùng bên sẽ bị gộp; chấp nhận vì hiếm và vẫn phản ánh áp lực mua/bán.

### 6.4 Cooldown và tính idempotent (bước 4)

- Collection `{STATE_PREFIX}_cooldown`: document `cooldown:{symbol}:{alert_type}` lưu thời điểm sự kiện của
  cảnh báo được phát gần nhất; document `emitted:{alert_id}` đánh dấu cảnh báo đã phát. Cả hai có `expires_at`
  với TTL index.
- Một upsert có điều kiện (không khớp thì trùng `_id`, Mongo báo lỗi) kiểm tra và ghi nguyên tử: cảnh báo đã từng phát luôn được phát lại (Spark chạy lại
  batch); ngược lại phát nếu cảnh báo mới cách cảnh báo trước ≥ `ALERT_COOLDOWN_SECONDS` (mặc định 300)
  **theo thời gian sự kiện**. Cảnh báo có thời điểm sớm hơn cảnh báo đã phát bị chặn.
- Trạng thái Mongo gắn với checkpoint: xử lý lại dữ liệu từ đầu với checkpoint mới thì dùng
  `STATE_PREFIX` mới (hoặc xóa collection cũ), nếu không cooldown cũ sẽ chặn cảnh báo của dữ liệu cũ.
- `alert_id` cố định: `WHALE|BTCUSDT|<mã lần khớp đầu tiên>`, `VOLUME_SPIKE|BTCUSDT|<mốc nến>`. Serving layer
  upsert theo `alert_id` nên bản phát lại không thành cảnh báo trùng.
- Trong một batch, cảnh báo được xử lý theo thứ tự thời gian sự kiện.

### 6.5 Chấm điểm mô hình (bước 5)

Bốn mô hình của đặc tả chương 9 (`m1_anomaly`, `m2_up_15m`, `m4a_volume`, `m4b_price`) do batch
layer huấn luyện và lưu theo bố cục `{ML_MODEL_DIR}/{tên}/{phiên bản}/` với `model/` (PipelineModel)
và `meta.json` ghi sau cùng. Hợp đồng đầy đủ (đầu vào, đầu ra, phiên bản) ở README mục
"Mô hình MLlib" và docstring `speed_layer/ml.py`.

- `ModelRegistry` quét thư mục mỗi `ML_RELOAD_SECONDS`, giữ đúng một phiên bản đang dùng cho mỗi
  mô hình (luật bất biến 5) và nạp phiên bản lớn nhất có `meta.json`.
- Với mỗi batch nến đã chốt, `ModelScorer` chấm các nến có đủ đặc trưng (≥ 20 nến lịch sử) bằng
  một plan Spark nối bốn `transform` và một lần `collect`, rồi điền `anomaly_score`, `up_prob_15m`,
  `volume_forecast`, `volume_vs_forecast`, `price_forecast_15m`, `price_forecast_15m_rmse` (từ
  `meta.json`) và `model_versions` vào bản ghi `crypto_speed_bars`.
- `anomaly_score` ≥ `ML_SCORE_THRESHOLD` (mặc định 0.8) tạo cảnh báo `ML_PUMP_DUMP`.
- Không có `ML_MODEL_DIR` hoặc thiếu mô hình: trường tương ứng là `null`, không bịa số.

### 6.6 Số liệu vận hành (đặc tả mục 10.3)

`speed_layer/ops.py` phục vụ `/metrics` theo định dạng text của Prometheus bằng `http.server`
(cổng `METRICS_PORT`, mặc định 9108), không thêm thư viện. Danh sách số liệu và truy vấn Grafana
ở README mục "Giám sát vận hành".

- Thời gian xử lý, số dòng vào của từng micro-batch theo query: chép từ `StreamingQueryListener`
  của Spark, không tự đo trong processor.
- Mốc mở nến mới nhất theo cặp (`speed_latest_bar_start_seconds`) và bộ đếm, độ trễ cảnh báo theo
  loại: ghi trong `BarsProcessor` và `WhalesProcessor` sau khi phát.
- Xuất giá trị thô, Grafana tính tuổi và tốc độ bằng `time()` và `rate()`: Speed treo thì tuổi
  nến trên Grafana vẫn tăng, đúng điều AT-14 cần phát hiện.

## 7. Định dạng đầu ra

`crypto_speed_metrics` (key = symbol):

```json
{"id":"BTCUSDT|1m|1797387180000","symbol":"BTCUSDT","window":"1m",
 "window_start":"...","window_end":"...","open":..,"high":..,"low":..,"close":..,
 "base_volume":..,"quote_volume":..,"trade_count":..,"vwap":..,
 "taker_buy_base_volume":..,"taker_buy_quote_volume":..,"taker_buy_ratio":..,"computed_at":"..."}
```

`crypto_speed_bars` (key = symbol), một bản ghi cho mỗi nến 1 phút đã chốt. Các trường mô hình
(`anomaly_score`, `up_prob_15m`, `volume_forecast`, `volume_vs_forecast`, `price_forecast_15m`)
là `null` khi chưa có mô hình tương ứng hoặc nến chưa đủ lịch sử:

```json
{"id":"BTCUSDT|1797387180000","symbol":"BTCUSDT","window_start":"...","window_start_ms":1797387180000,
 "open":..,"high":..,"low":..,"close":..,"base_volume":..,"quote_volume":..,"trade_count":..,
 "taker_buy_quote_volume":..,"taker_buy_ratio":..,
 "return_pct":..,"log_quote_volume":..,"history_bars":60,"hour_of_day":2,
 "volume_z":..,"return_z":..,"volume_ratio":..,"trade_count_ratio":..,"avg_trade_size_ratio":..,
 "quote_volume_lag_1":..,"...":"lag 1..5 của quote_volume và return_pct",
 "anomaly_score":..,"up_prob_15m":..,"volume_forecast":..,"volume_vs_forecast":..,
 "price_forecast_15m":..,"price_forecast_15m_rmse":..,"model_versions":{"m1_anomaly":"...", "...":"..."},
 "computed_at":"..."}
```

`crypto_speed_alerts` (key = symbol); `kind` chỉ khác `null` ở `VOLUME_SPIKE`:

```json
{"alert_id":"VOLUME_SPIKE|BTCUSDT|1797387180000","alert_type":"VOLUME_SPIKE",
 "symbol":"BTCUSDT","event_time":"...","severity":"high","direction":"buy","kind":"large_orders",
 "metrics":{"volume_z":4.2,"volume_ratio":6.1,"trade_count_ratio":1.2,"avg_trade_size_ratio":5.0,
            "return_z":0.3,"taker_buy_ratio":0.72,"quote_volume":...},"message":"...",
 "detected_at":"..."}
```

## 8. Phần còn để mở

- Đã chốt MongoDB (2026-12-28): speed tự upsert hai đầu ra vào database `crypto`, collection
  `{STATE_PREFIX}_closed_bars` (`_id` = `id`) và `{STATE_PREFIX}_alerts` (`_id` = `alert_id`), cùng nội dung
  với hai topic Kafka. Kafka vẫn giữ cho ai cần đọc theo luồng. Hai collection chưa có TTL.
- Ngưỡng cá voi và z-score cần tinh chỉnh khi có dữ liệu thật dài ngày.

## 9. Luồng tin tức (chưa làm)

Khi có nguồn tin, crawl layer cần ghi topic `crypto_news` với tối thiểu:
`news_id`, `published_at` (UTC), `symbols` (mảng cặp liên quan), `title`, `source`.
Speed layer sẽ gắn số tin trong N phút trước vào cảnh báo đột biến.

## 10. Kiểm thử

- Unit test (pytest): parse và chuẩn hóa, chỉ số cửa sổ (Spark batch), z-score, cooldown (mongod thật chạy cục bộ), chấm điểm mô hình.
- Kiểm thử đầu-cuối: Kafka và MongoDB cục bộ, producer giả lập phát dữ liệu có đột biến và cá voi đã biết,
  kiểm tra nội dung hai topic đầu ra, chạy lại job từ checkpoint để xác nhận không trùng.
- Chạy với dữ liệu thật: producer WebSocket của crawl layer → Kafka → speed layer trong vài phút.
