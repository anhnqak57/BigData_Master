# Serving Layer

FastAPI phục vụ bản build của [Spikelens](../web/README.md) và các [API Batch](../batch_layer/README.md) trên cùng cổng. Chạy theo [hướng dẫn gốc](../README.md). Chỉ bind cổng HTTP vào loopback. Các API thị trường và thống kê vận hành đọc được trong mạng cục bộ.

## Dữ liệu

Các đường dẫn sau dùng tiền tố `/api/v1`. Mốc thời gian là mili giây UTC. Trình duyệt cập nhật giá, giao dịch và cảnh báo mỗi 3 giây. Thống kê được tải lại theo phút.

| Đường dẫn | Nguồn |
|---|---|
| `/dashboard/snapshot` | Giá, lệnh mới từ Kafka và cảnh báo gần nhất của Speed |
| `/dashboard/bars` | Nến theo cặp và khung, trước mốc `before` loại trừ, tối đa 1.500 nến |
| `/dashboard/market`, `/dashboard/overview`, `/dashboard/ticker` | Lịch nhiệt, số cảnh báo và thống kê giá theo số phút thực thu |
| `/dashboard/events` | Đột biến Batch và Speed trong khoảng từ `from_ms` đến trước `to_ms` |
| `/live` | Bộ nhớ giao dịch gần nhất của một cặp, tối đa một giờ |
| `/history` | Trang lịch sử Batch kèm chỉ báo và sự kiện |
| `/admin/batch-runs` | Kết quả và số dòng theo lần chạy Batch |

Khi trùng mốc, nến Batch đã công bố được ưu tiên, sau đó là Speed và cuối cùng là dữ liệu tạm từ giao dịch Kafka. Phần mới được gộp theo khung UTC. Khoảng thiếu nến và điểm mô hình chưa có được giữ trống. Giá trị tạm từ Kafka có thể thiếu giao dịch khi mới khởi động. Tín hiệu trực tiếp cần Speed và mô hình tương ứng. Consumer không chia sẻ group với Speed và chỉ đọc bù tối đa 100.000 bản ghi mỗi partition.

## Tài khoản

Cấp tài khoản bằng `docker compose exec serving python accounts.py TEN_DANG_NHAP`. MongoDB lưu mật khẩu đã băm với scrypt, bản vẽ theo cặp và phiên có hạn 8 giờ. API tài khoản dùng cookie HttpOnly, SameSite Strict. Các yêu cầu ghi cần header `X-Spikelens: 1`. Đổi mật khẩu vô hiệu hóa phiên cũ. Tên admin chỉ là tên tài khoản. Không có đăng ký công khai.

## Kiểm thử

```bash
docker compose exec -T serving python -m unittest test_live test_dashboard
docker compose exec -T serving python -m unittest test_http
```

Nhóm HTTP cần BTCUSDT, ETHUSDT, kết quả Batch đủ các job và luồng trades đang hoạt động.
