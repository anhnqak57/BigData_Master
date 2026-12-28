# Spikelens · giao diện web

Giao diện trực quan hóa của đề tài phát hiện đột biến khối lượng giao dịch crypto.
Phạm vi và hành vi theo [đặc tả nghiệp vụ v1.0](../docs/product/dac-ta-nghiep-vu-v1.0.md).

## Đang có gì

F1 đến F7, R1 đến R3, M1 đến M5 và H1 đến H3 của đặc tả (mục 11), chạy trên dữ liệu giả lập.

| Màn | Đường dẫn | Nội dung |
|---|---|---|
| W-MON-01 Giám sát trực tiếp | `/` | Số tổng quan, lịch nhiệt theo cụm coin, bảng cảnh báo "Tất cả" và "Của tôi" |
| W-CHT-01 Biểu đồ một cặp | `/chart/BTCUSDT` | Nến 1m, 5m, 15m, 1h, cảnh báo, cá voi, kết quả mô hình, công cụ vẽ |
| W-CHT-02 Chọn chỉ báo | nút "Chỉ báo" | MA, EMA, BOLL, VOL, RSI, MACD, tỷ lệ mua chủ động |
| W-CHT-03 Chi tiết sự kiện | thẻ "Sự kiện" | Chỉ số của nến được chọn, diễn biến giá sau các đột biến tương tự |
| W-RUL-01 Quy tắc của tôi | `/rules` (cần đăng nhập) | Tạo, sửa, bật, tắt, xóa quy tắc; chạy thử 30 ngày |
| W-RUL-02 Quy tắc mẫu | hộp thoại ở `/rules` | Ba mẫu để chọn rồi sửa |
| W-HIS-01 Lịch sử và thống kê | `/history` | Lịch nhiệt giờ × thứ, số đột biến theo cặp, biến động giá sau đột biến, hồ sơ khối lượng, bảng sự kiện |
| W-MDL-01 Mô hình | `/models` | Chỉ số của từng mô hình và bảng cụm coin |
| W-ACC-01 Đăng nhập | `/login` | Tên đăng nhập, mật khẩu |
| W-ACC-02 Đăng ký | `/register` | Tên đăng nhập, mật khẩu, nhập lại mật khẩu |
| W-ACC-03 Tài khoản | `/account` (cần đăng nhập) | Đổi mật khẩu, số quy tắc và bản vẽ, đăng xuất |

## Chưa làm

- R4: thông báo qua Telegram hoặc email.
- Backend web và bản `Feed` gọi API thật.
- Bản di động, giao diện sáng, đồng bộ dữ liệu giả lập giữa nhiều tab.
- AT-08 (100 kết nối) và AT-14 (Grafana) thuộc backend và vận hành.

## Dữ liệu

Chưa có Backend web nên mọi thứ được giả lập ngay trong trình duyệt (`src/lib/mock/`): nến và lệnh cá voi 30 ngày,
chỉ số, cảnh báo, kết quả mô hình (không phải mô hình đã huấn luyện), lịch sử, chạy thử quy tắc và đăng nhập.
Thanh trên luôn hiện nhãn "Dữ liệu giả lập". Đây không phải dữ liệu thị trường.

Đăng nhập giả lập: tài khoản chỉ nằm trong trình duyệt này, đừng dùng mật khẩu thật. Tài khoản (mật khẩu đã băm),
phiên, quy tắc, cảnh báo riêng, bản vẽ và chỉ báo lưu trong `localStorage`, khóa `spikelens.mock.v1`. Khách vẽ và
chọn chỉ báo được nhưng tải lại trang là mất. Để xóa hết, chạy trong Console của trình duyệt rồi tải lại trang:

```js
localStorage.removeItem('spikelens.mock.v1')
```

Thêm `?no-models` vào địa chỉ lúc mở ứng dụng (ví dụ `/models?no-models`) để xem chế độ chưa có mô hình.

Mọi màn lấy dữ liệu qua interface `Feed` trong `src/lib/feed.ts`. Khi có Backend web,
viết một bản `Feed` gọi API thật và đổi dòng `export const feed` trong file đó.

## Chạy

Cần Node 20.19+, 22.13+ hoặc 24+.

```bash
npm install
npm run dev      # mở http://localhost:5173
npm test         # toàn bộ kiểm thử
npm run lint
npm run build    # kiểm tra kiểu cả file test rồi đóng gói
```

## Công nghệ

React, Vite, TypeScript, Tailwind CSS, shadcn/ui (quyết định D11), KLineCharts cho biểu đồ nến.
