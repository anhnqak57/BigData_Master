# Spikelens · BigData_Master

Theo dõi biến động và đột biến khối lượng trên Binance Spot. Giao diện React và API dùng chung một địa chỉ cục bộ.

```mermaid
flowchart LR
  REST[Binance REST] --> C[crawler] --> K[Kafka crypto_klines_1m] --> S[sink] --> H[HDFS]
  H --> B[Spark Batch] --> M[(MongoDB crypto)]
  WS[Binance WebSocket] --> T[trades] --> KT[Kafka crypto_trades] --> SP[Spark Speed]
  B --> V[models] --> SP
  SP --> M
  KT --> API[FastAPI]
  M --> API --> UI[Spikelens]
```

## Khởi động

Dùng Docker Engine với Compose v2 và Bash tại thư mục gốc. Cần mạng để tải image, thư viện và dữ liệu Binance. Dành đủ bộ nhớ cho hai tiến trình Spark, HDFS, Kafka và MongoDB chạy đồng thời.

```bash
bash run-lambda.sh
docker compose ps -a
docker compose logs --tail 20 crawler sink batch speed serving
```

Trên Windows với bản WSL `BigDataDocker` có sẵn, chạy `wsl -d BigDataDocker -u root -- bash run-lambda.sh` và giữ WSL hoạt động. Script dùng chung ngày UTC kết thúc, nạp bù hai tháng gần nhất đã đóng, chạy Batch một lần rồi trả mã thoát của Batch. Crawler lịch sử và sink kết thúc với mã 0 là bình thường. Các dịch vụ trực tiếp tiếp tục chạy.

Mở [Giám sát](http://127.0.0.1:8080/), [Biểu đồ](http://127.0.0.1:8080/chart/BTCUSDT), [Phân tích](http://127.0.0.1:8080/analytics), [Lịch sử](http://127.0.0.1:8080/history) hoặc [Mô hình](http://127.0.0.1:8080/models). [OpenAPI](http://127.0.0.1:8080/docs) mô tả các truy vấn. Dùng `SERVING_PORT` nếu cần đổi cổng mặc định.

## Chạy lại với lịch sử đã có

```bash
docker compose build crawler speed serving
docker compose up -d trades speed serving
```

Nến trực tiếp xuất hiện khi có giao dịch. Speed cần tối thiểu 20 nến lịch sử để tính z-score. Các mục phân tích dựa vào lần Batch đã công bố. Dùng `SYMBOLS` để chọn các cặp USDT và `END_DATE` dạng YYYY-MM-DD để đặt ngày kết thúc loại trừ. Mặc định có 10 cặp. Giữ cùng cấu hình giữa các lần chạy.

## Tài khoản và dừng dịch vụ

Các trang thị trường cho phép khách xem. Tạo tài khoản cục bộ một lần để lưu chỉ báo và bản vẽ. Lệnh hỏi mật khẩu trong terminal và giữ nguyên tài khoản đã tồn tại.

```bash
docker compose exec serving python accounts.py admin
```

Dùng [Đăng nhập](http://127.0.0.1:8080/login) và chọn tên tài khoản để đổi mật khẩu hoặc đăng xuất. Chỉ sử dụng trên máy cục bộ. Dừng bằng `docker compose stop` để giữ dữ liệu, mô hình và checkpoint.

[Thu thập](crawler/README.md) · [Batch](batch_layer/README.md) · [Speed](speed_layer/README.md) · [Serving](serving_layer/README.md) · [Web](web/README.md) · [Quy tắc phát triển](rules/README.md)
