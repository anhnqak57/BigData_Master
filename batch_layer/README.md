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
