# BigData_Master

## Crawler Binance Spot

Crawler Python thu thập nến giá (OHLCV), giao dịch gần nhất và ảnh chụp sổ lệnh từ [API công khai Binance Spot](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md). Cách chọn ba loại dữ liệu dựa trên các producer và trình lấy lịch sử trong [repo tham khảo](https://github.com/VVThanh-hnahTVV/2025_1-BigData-Cryptocurrency/tree/f1706d4dc1584b4c14d1908a4e449f8e132edcbb/Kafka).

Chạy từ thư mục gốc với Python 3.10 trở lên. Crawler dùng thư viện chuẩn Python và lấy dữ liệu theo từng lần chạy qua REST API.

```powershell
python crawler/binance_crawler.py --symbols BTCUSDT ETHUSDT --output crawler/data/binance_sample.jsonl
```

Mặc định, mỗi cặp có tối đa 5 nến 1 phút, 5 giao dịch và 1 ảnh chụp sổ lệnh với tối đa 5 mức giá mỗi bên. Các yêu cầu mạng chạy tuần tự. File đích được thay thế sau khi toàn bộ lượt thu thập thành công.

Để lấy một lô nến lịch sử, chọn `--types kline` và thêm mốc `--start` hoặc `--end`. Mỗi cặp lấy tối đa 1.000 nến trong một lần chạy. Ngày theo định dạng `YYYY-MM-DD` được hiểu là 00:00 UTC.

```powershell
python crawler/binance_crawler.py --symbols BTCUSDT --types kline --interval 1h --start 2026-01-01 --end 2026-01-02 --kline-limit 24 --output crawler/data/btc_history.jsonl
```

## File dữ liệu mẫu

[crawler/data/binance_sample.jsonl](crawler/data/binance_sample.jsonl) được tạo bằng lệnh đầu tiên từ dữ liệu thực mà Binance trả về.

Mỗi dòng là một bản ghi JSON có `source`, `type`, `symbol`, `fetched_at_ms` và `data`. Các trường đuôi `_ms` dùng Unix epoch tính bằng mili giây. Giá và khối lượng được giữ ở dạng chuỗi thập phân theo API.

| `type` | Nội dung `data` |
| --- | --- |
| `kline` | Thời gian mở và đóng, OHLC, khối lượng, số giao dịch và khung nến. `closed_at_run_start` cho biết thời điểm đóng nến đã qua theo giờ Binance lấy đầu lượt chạy. |
| `trade` | ID, thời điểm giao dịch, giá, khối lượng, giá trị theo đồng định giá và cờ `buyer_is_maker`. |
| `order_book` | `last_update_id` cùng hai mảng `bids` và `asks`. Mỗi mức giá là cặp `[giá, khối lượng]`. |

Xem các tùy chọn với `python crawler/binance_crawler.py --help`.
