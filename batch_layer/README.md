# Lambda trên Docker

Luồng lịch sử lấy nến Binance REST → crawler → Kafka crypto_klines_1m → sink → HDFS → Spark 4.3 → MongoDB crypto.
Luồng trực tiếp lấy từng giao dịch WebSocket → trades → Kafka crypto_trades. Consumer Speed thuộc nhánh riêng.
Các lớp trong Compose này không dùng Redis. MongoDB, Kafka và Hadoop chỉ mở trong mạng Compose.

## Cách chạy

Từ PowerShell tại thư mục gốc của worktree Batch, dùng môi trường WSL đã cài trên ổ D.

```powershell
wsl -d BigDataDocker -u root -- bash run-lambda.sh
wsl -d BigDataDocker -u root -- docker compose ps -a
wsl -d BigDataDocker -u root -- docker compose logs -f batch
```

Trong Linux có Docker Engine và Compose v2, chạy `bash run-lambda.sh`. Script dùng
`./crawler` sau khi tích hợp hai nhánh. Trước khi tích hợp, mặc định dùng worktree
`../BigData_Crawler/crawler` hoặc đường dẫn trong `CRAWLER_DIR`. Khi clone riêng nhánh
Batch, cần cung cấp thư mục Crawler có Dockerfile từ nhánh tương ứng.
Không chạy hai đợt Batch đồng thời. Giữ WSL chạy để duy trì dịch vụ trực tiếp.

Ngày UTC kết thúc bị loại trừ. Mặc định là hôm nay, lùi hai tháng theo lịch.
Có thể cấu hình danh sách 10–20 cặp qua SYMBOLS, phân cách bằng dấu phẩy.
Cấu hình mẫu chọn cố định 10 cặp. Không tự xếp hạng theo thanh khoản.
Mỗi lần chạy sẽ bù ngày thiếu rồi tính lại cửa sổ. TRAIN=0 bỏ qua M1, M2, M4a, M4b.
M3 vẫn phân cụm lại. Ví dụ chạy thủ công hoặc gọi hằng ngày từ cron sau 00:00 UTC.

```sh
END_DATE=2026-12-27 TRAIN=0 bash run-lambda.sh
docker compose exec -T namenode hdfs dfs -count /lambda/raw
docker compose exec -T namenode hdfs fsck /lambda
docker compose exec -T kafka /opt/kafka/bin/kafka-get-offsets.sh --bootstrap-server kafka:9092
docker compose exec -T mongo mongosh --quiet crypto --eval 'printjson(db.batch_runs.find().sort({started_at:-1}).limit(1).toArray())'
docker compose exec -T mongo mongosh --quiet crypto --eval 'printjson(db.model_registry.find().toArray())'
docker compose stop
```

Không có lịch tự chạy trên máy. Để chạy lại sau khi dừng dùng script trên.
Dữ liệu nằm trong các volume name, blocks, serving và models. Không dùng down -v nếu cần giữ dữ liệu.
HDFS một DataNode, một bản sao, Kafka một broker và Spark local[2] dành cho demo.
Kafka lưu tạm trong container. Khi thay container, dữ liệu topic có thể mất, nến lịch sử
đã công bố vẫn còn trên HDFS. Chưa có HA, xác thực dịch vụ hoặc chính sách dọn snapshot cũ.

## Dữ liệu và kết quả

- File nguồn theo ngày nằm ở `/lambda/raw/binance/spot/klines_1m/v1/<tập cặp>/dt=YYYY-MM-DD/klines_1m_YYYY-MM-DD.jsonl.gz`.
  Mỗi dòng là một nến. Xem README của crawler để biết các trường, khóa Kafka và quy tắc phục hồi.
- Spark đọc đúng các đường dẫn của hai tháng, kiểm tra đủ phút và khóa duy nhất, sau đó ghi
  `/lambda/curated/<bảng>/as_of=YYYY-MM-DD/part-*.snappy.parquet`. Ngày as_of là mốc cuối loại trừ.
  Mỗi thư mục là một snapshot đầy đủ. Spark tự đặt tên part. Đọc cả thư mục một ngày, tránh gộp nhiều snapshot.
  Chạy lại cùng mốc thay thế snapshot đó. Mỗi batch ghi bảng tạm Mongo rồi kiểm tra số dòng và tạo unique index
  trước khi đổi tên từng bảng. Các bảng có thể khác phiên bản nếu job lỗi giữa chừng.
- ohlcv_1m, ohlcv_5m, ohlcv_15m, ohlcv_1h, bar_features và spike_events dùng khóa (symbol, open_time_ms).
  Giữ cả phút khối lượng bằng 0, log và tỉ lệ không xác định là null. Speed chỉ thu giao dịch dương,
  nên cửa sổ có phút trống có thể khác. Lợi suất tương lai 5/15/60 phút chưa đủ dữ liệu là null.
- volume_baseline dùng (symbol, hour_of_day UTC) trong 30 ngày gần nhất. coin_clusters dùng (symbol, date).
  Mongo lưu cụm của kỳ mới nhất, ngày cũ tra ở HDFS. batch_runs ghi trạng thái, thời lượng và số dòng.
- Mô hình lưu ở `/lambda/models/<name>/<version>/model`, bản cho Speed nằm ở volume
  `/models/<name>/<version>/{model,meta.json}`. Gắn volume chỉ đọc vào Speed, đặt ML_MODEL_DIR=/models.
  model_registry giữ (name, version), đường dẫn, ngày huấn luyện, metrics và trạng thái trained.
  Việc đánh dấu mô hình đang dùng cần tín hiệu nạp từ Speed.
- M1 dùng phương án Random Forest trong đặc tả vì image MLlib không có Isolation Forest tích hợp.
  Quy ước nhãn dương là volume_z ≥ 3 và biến động tuyệt đối sau 15 phút ≥ 0,5% (MOVE_PCT trong container).
  M2 dùng GBT, M3 K-Means với 3 cụm, M4a và M4b hồi quy tuyến tính. Dùng khoảng 20% cuối
  để đánh giá và chừa 15 phút giữa tập học và tập kiểm tra. M4a chỉ dùng giờ và năm nến trước.
  Chỉ số dự đoán trực tiếp do Speed tính. Chưa đánh giá từng mô hình theo từng cặp riêng.

## Kiểm thử

```sh
docker compose run --rm --no-deps --entrypoint /opt/spark/bin/spark-submit batch --master 'local[2]' --conf spark.sql.shuffle.partitions=2 /app/test_batch.py
```

Dựa trên [đặc tả v1.0](../docs/product/dac-ta-nghiep-vu-v1.0.md) mục 5.1, 6.2, 7.3, 8 và 9.
Tham khảo các job tổng hợp OHLC và huấn luyện trong Spark/batch của repo tham khảo.
Dùng min_by và max_by theo thời gian để chọn đúng giá đầu và cuối khi dữ liệu bị chia phân vùng.

## Phân tích kỹ thuật và quan hệ giữa các coin

Lệnh mặc định chạy cả ba job sau khi hoàn tất các bước cũ. Để chạy riêng, cần có
snapshot HDFS cùng ngày của ohlcv_1m, ohlcv_5m, ohlcv_15m, ohlcv_1h và spike_events.
Dùng END_DATE của snapshot, không lấy lại dữ liệu từ sàn. Chạy lần lượt, tránh chạy
đồng thời các job ghi cùng bảng. Lệnh sau dùng trong Linux/WSL tại gốc repo.

```sh
docker compose build batch
export END_DATE=2026-12-27
docker compose run --rm --no-deps batch --job analytics
# Hoặc chọn riêng từng bước
docker compose run --rm --no-deps batch --job indicators
docker compose run --rm --no-deps -e MIN_SUPPORT=0.003 -e MIN_CONFIDENCE=0.1 batch --job fp-growth
docker compose run --rm --no-deps batch --job correlation
docker compose run --rm --no-deps --entrypoint /opt/spark/bin/spark-submit batch --master 'local[2]' --conf spark.sql.shuffle.partitions=2 /app/test_analytics.py
```

Kết quả ghi Parquet vào /lambda/curated theo cùng quy ước snapshot ở trên và
công bố sang MongoDB crypto. Mỗi lần chạy thay thế bảng tương ứng trong MongoDB.
Khi chạy riêng với ngày cũ, kiểm tra ngày đầu vào để tránh phục vụ các bảng lệch kỳ.

### Chỉ báo W-CHT-02

`technical_indicators` có khóa (symbol, interval, open_time_ms), mỗi nến đã đóng
có một dòng trên 1m, 5m, 15m và 1h. Đơn vị chu kỳ là số nến trên chính khung đó.
Mỗi chuỗi tính độc lập, tuần tự từ đầu snapshot, không đặt lại khi sang ngày mới.

| Chỉ báo | Cột | Cách tính |
|---|---|---|
| MA | sma_20 | Trung bình 20 giá đóng gần nhất gồm nến hiện tại |
| EMA | ema_12, ema_26 | Khởi tạo bằng SMA rồi dùng hệ số 2/(N+1) |
| BOLL | boll_lower, sma_20, boll_upper | SMA20 ± 2 độ lệch chuẩn tổng thể |
| RSI | rsi_14 | Wilder 14 thay đổi giá, quy ước 50 nếu cả hai trung bình bằng 0 |
| MACD | macd, macd_signal, macd_histogram | EMA12 trừ EMA26, EMA9 của MACD và hiệu hai đường |
| VOL | base_volume, quote_volume | Lượng coin và giá trị USDT của nến |

Giá trị chưa đủ dữ liệu là null. Ví dụ đường tín hiệu MACD bắt đầu ở nến 34.
Các chu kỳ là mặc định cố định. Job này phục vụ phân tích lịch sử, giữ nguyên hợp đồng đầu vào
MLlib hiện dùng của Speed và M2. Giá trị EMA ở đầu snapshot có thể khác biểu đồ dùng lịch sử dài hơn.

### FP-Growth

`frequent_itemsets` lưu các tập phổ biến (kể cả tập đơn) theo itemset_id và
`association_rules` lưu luật theo rule_id. Mỗi khoảng UTC 5 phút [t, t+5 phút)
là một giao dịch FP-Growth. Mỗi cặp xuất hiện tối đa một lần khi có sự kiện volume spike
sau cooldown, không phân biệt hướng. Giữ cả giỏ rỗng. Ngưỡng mặc định support 0,3%,
confidence 10%. Giảm ngưỡng có thể làm số tập phổ biến tăng rất nhanh.

- freq là số cửa sổ chứa toàn bộ tập. support = freq / windows.
- confidence(A → B) = số cửa sổ chứa cả A và B chia số cửa sổ chứa A.
- lift = confidence chia support của B. Giá trị trên 1 biểu thị đồng xuất hiện cao hơn mức độc lập.
- A → B diễn tả điều kiện trong cùng cửa sổ. Thứ tự thời gian và quan hệ nhân quả chưa được kiểm định.

### Coin Correlation

`coin_correlations` có khóa (period, symbol_a, symbol_b). Mỗi cặp chỉ có một chiều theo
thứ tự chữ cái. Pearson được tính trên lợi suất close(t)/close(t-5 phút)-1, ghép đúng
thời điểm UTC. Loại lợi suất bắc qua khoảng trống. Khi một chuỗi có phương sai bằng 0,
pearson là null. Cột samples, first_ms, last_ms cho biết số và phạm vi quan sát.
Các kỳ full, 30d và 7d đều kết thúc trước END_DATE. Mốc 7d và 30d tính theo giờ mở
nến, có dùng giá đóng nến trước ranh giới để tính lợi suất đầu kỳ.
