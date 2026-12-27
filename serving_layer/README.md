# Spikelens — Serving Layer MVP

Mở [dashboard](http://127.0.0.1:8080) hoặc [Swagger UI](http://127.0.0.1:8080/docs).
FastAPI phục vụ giao diện và API chỉ đọc trong một container. Cổng mặc định chỉ gắn
với loopback. MVP chưa có xác thực hoặc phân quyền, kể cả API lịch sử chạy Batch.

## Khởi động

Chạy lệnh tại thư mục gốc repo. Nếu máy đã có MongoDB, Kafka và Crawler đang chạy,
chỉ cần build và bật Serving. Thao tác này không chạy lại Batch.

```powershell
wsl -d BigDataDocker -u root -- docker compose up -d --build serving
wsl -d BigDataDocker -u root -- docker compose ps
```

Trong Linux hoặc WSL, nếu cần chạy lại cả luồng giao dịch và đã có image Crawler:

```sh
docker compose up -d --build serving trades
docker compose logs -f serving trades
```

Khi cài mới, làm theo [hướng dẫn Batch](../batch_layer/README.md#cách-chạy) để có
thư mục Crawler từ nhánh feat/binance-crawler. Lệnh `bash run-lambda.sh` build Crawler,
Batch và Serving, bật trades rồi nạp lịch sử và tính Batch. Không chạy đồng thời hai lượt Batch.
Giữ WSL hoạt động. Trên máy Windows có thể giữ terminal chạy lệnh sau.

```powershell
wsl -d BigDataDocker -u root -- docker compose logs -f serving
```

Biến Compose `SERVING_PORT` đổi cổng máy chủ. `SYMBOLS` phải trùng Crawler và Batch.
Dừng riêng giao diện bằng `docker compose stop serving`. Không cần chạy Speed hoặc Redis.

## Các màn hình

| Màn hình | Dữ liệu và tương tác |
|---|---|
| [Thị trường](http://127.0.0.1:8080/#market) | Chọn coin, sắp xếp mức thay đổi, chuyển đường/nến. Giá, giao dịch, OHLC và khối lượng trực tiếp lấy từ Kafka. Chế độ lịch sử phân trang 160 nến, chọn 1m, 5m, 15m, 1h và chỉ báo. Chấm vàng đánh dấu đột biến Batch trên nến 1 phút. |
| [Phân tích](http://127.0.0.1:8080/#insights) | Đổi kỳ Pearson, chọn ô tương quan, xem cụm K-Means và số đột biến mỗi ngày. Chọn coin để lọc thống kê khối lượng theo giờ và FP-Growth. |
| [Batch jobs](http://127.0.0.1:8080/#batch) | Chọn lượt chạy để xem số dòng từng bảng, thời lượng, thành công/thất bại và metrics mô hình. Biểu đồ Crawler đếm giao dịch nhận được mỗi phút cho toàn bộ các cặp. |

## Dữ liệu và độ trễ

- [live.py](live.py) đọc partition của Kafka `crypto_trades` bằng consumer độc lập không commit offset.
  Dùng một worker Uvicorn. Khi khởi động hoặc kết nối lại, đọc tối đa 100.000 bản tin gần nhất
  mỗi partition, giữ tối đa 60 mốc phút và 20 giao dịch mỗi cặp trong RAM. Khử trùng theo
  (symbol, trade_id) trong 250.000 khóa gần nhất. Giá mở/đóng theo (trade_time_ms, trade_id).
- Trình duyệt tải `/api/v1/live?symbol=BTCUSDT` mỗi 2 giây khi tab đang hiện. Sau 30 giây
  không có giao dịch mới trên toàn bộ cặp, trạng thái chuyển sang chờ. Xem thời điểm khớp
  của từng cặp trong tooltip. Nến cuối đang hình thành. Chênh lệch tính từ giá mở đầu
  đến giá đóng cuối khoảng dữ liệu đã nhận. Khối lượng là tổng giá trị USDT.
  Không tạo nến giả cho phút thiếu giao dịch. Khoảng ở đầu cửa sổ có thể thiếu dữ liệu do giới hạn phát lại.
- [api.py](api.py) đọc các bảng MongoDB `crypto` do Batch công bố. Giao diện tải lại
  phần Batch mỗi 30 giây. Lịch sử, đột biến, chỉ báo và mô hình chỉ đổi khi có lượt Batch
  ghi dữ liệu mới. Không tự kích hoạt Spark từ web. `batch_runs` chỉ ghi khi job kết thúc,
  không có tiến độ từng stage. Tổng quan ghép số dòng thành công mới nhất mỗi bảng
  trong 50 lần chạy gần nhất, có thể khác kỳ. Xem từng lượt để đối chiếu.
- Đây là bộ tổng hợp tạm từ giao dịch thô cho MVP. Không ghi đè các collection Batch,
  không chạy suy luận Speed và không bảo đảm khôi phục giao dịch xảy ra lúc Crawler mất kết nối.

## API và kiểm tra

Xem [hợp đồng dữ liệu](../batch_layer/README.md#api-http-cho-serving) và
[OpenAPI JSON](http://127.0.0.1:8080/openapi.json). Ngoài 13 route tra cứu Batch còn có
`GET /api/v1/symbols`, `/api/v1/live`, `/api/v1/history` và `/api/v1/latest-spikes`.
History nhận symbol, interval và mốc before (ms UTC, loại trừ).

```sh
docker compose exec -T serving python -m unittest -v test_live
docker compose exec -T serving python -m unittest -v test_http
curl -fsS 'http://127.0.0.1:8080/api/v1/live?symbol=BTCUSDT'
```

Bộ test HTTP cần lịch sử, chỉ báo, sự kiện BTC, các bảng phân tích và luồng BTC đang chạy theo cấu hình demo.
Giao diện đóng gói bằng esbuild, dùng Lightweight Charts™ của TradingView, Lucide, cryptocurrency-icons,
Inter và JetBrains Mono. Không cần máy chủ CDN khi sử dụng.
