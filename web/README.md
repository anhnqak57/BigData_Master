# Spikelens · giao diện web

Giao diện trực quan hóa của đề tài phát hiện đột biến khối lượng giao dịch crypto.
Phạm vi và hành vi theo [đặc tả nghiệp vụ v1.0](../docs/product/dac-ta-nghiep-vu-v1.0.md).

## Dữ liệu

Mặc định giao diện dùng [Serving](../serving_layer/README.md). Chạy dịch vụ theo [hướng dẫn gốc](../README.md) trước khi mở Vite. Vite chuyển tiếp `/api` tới `127.0.0.1:8080`. Khi mất kết nối, giao diện báo lỗi và thử lại. Trang Phân tích hiển thị chỉ báo, tương quan lợi suất và các nhóm đột biến từ Batch.

Dùng `npm run dev -- --mode demo` để phát triển với dữ liệu giả lập. Chỉ chế độ này có đăng ký trên trình duyệt, quy tắc cá nhân, chạy thử quy tắc và tham số `?no-models`. Tài khoản demo nằm trong localStorage, tách biệt với tài khoản MongoDB. Tránh dùng mật khẩu thật trên bản demo.

## Chạy

Cần Node 20.19+, 22.13+ hoặc 24+.

```bash
npm ci
npm run dev      # mở http://localhost:5173
npm test         # toàn bộ kiểm thử
npm run lint
npm run build    # kiểm tra kiểu cả file test rồi đóng gói
```

## Công nghệ

React, Vite, TypeScript, Tailwind CSS, shadcn/ui (quyết định D11), KLineCharts cho biểu đồ nến.
