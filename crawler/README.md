# Thu thập dữ liệu Binance Spot

Dùng chung image cho ba tiến trình độc lập. Compose nằm ở nhánh `feat/batch-layer`.
Khi hai nhánh còn ở hai worktree, đặt `CRAWLER_DIR` trỏ đến thư mục này trước khi build.

| Lệnh container | Đầu vào | Đầu ra |
| --- | --- | --- |
| history | REST klines, tối đa 1.000 nến/lần | Kafka `crypto_klines_1m` |
| sink | Kafka `crypto_klines_1m` | HDFS qua WebHDFS |
| stream | WebSocket trade cho từng cặp | Kafka `crypto_trades` cho Speed |

`SYMBOLS` gồm các cặp USDT cách nhau bằng dấu phẩy. `END_DATE` là ngày UTC loại trừ,
mặc định hôm nay. Nạp từ ngày tương ứng hai tháng trước, chặn ở ngày cuối tháng nếu cần.
Ví dụ với 2026-12-27, khoảng nạp là [2026-10-27, 2026-12-27).
Cả hai tiến trình history và sink phải dùng cùng cấu hình. `BROKERS` mặc định là
`kafka:9092`, `WEBHDFS` mặc định là `http://namenode:9870/webhdfs/v1`.

## Hợp đồng dữ liệu

- Topic lịch sử dùng partition 0. Khóa UTF-8 `YYYY-MM-DD:SYMBOL`, value là JSON Lines
  nén gzip của đúng 1.440 nến đã đóng theo thứ tự phút tăng dần. Producer chờ Kafka xác nhận.
- Producer chỉ kiểm tra metadata HDFS để bỏ qua ngày đã đủ. Sink đọc lại topic từ đầu,
  bỏ qua ngày đã công bố, loại trùng theo ngày và cặp, kiểm tra đủ các phút và cặp trước khi ghi.
  Sau khi DataNode nhận đủ file tạm, sink đổi tên bằng RENAME. Nếu Kafka đã hết hạn lưu,
  chạy lại cả producer và sink để bù ngày thiếu từ Binance.
- Mỗi ngày có một file
  `/lambda/raw/binance/spot/klines_1m/v1/<các cặp sắp xếp nối bằng dấu gạch ngang>/dt=YYYY-MM-DD/klines_1m_YYYY-MM-DD.jsonl.gz`.
  Sắp theo cặp rồi thời gian. Mỗi dòng có symbol, interval, closed_at_run_start, open_time_ms,
  close_time_ms, open, high, low, close, base_volume, quote_volume, trade_count,
  taker_buy_base_volume, taker_buy_quote_volume. Giữ số thập phân dạng chuỗi như Binance.
  Thời gian là milliseconds UTC. Khóa logic là (symbol, open_time_ms).
- Topic trực tiếp dùng khóa symbol, value là JSON theo cấu trúc trade của binance_crawler.py.
  Compose khởi động lại stream khi mất kết nối. Chưa bù các giao dịch bị mất khi WebSocket ngắt.
  Nến lịch sử lấy độc lập từ REST.

## Kiểm thử

Chạy trong thư mục crawler với Docker Engine đang hoạt động.

```sh
docker build -t bigdata-crawler:local .
docker run --rm -v "$PWD/test_pipeline.py:/app/test_pipeline.py:ro" --entrypoint python bigdata-crawler:local -m unittest test_pipeline
```
