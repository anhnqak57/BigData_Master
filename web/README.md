# Spikelens · giao diện web

Giao diện trực quan hóa của đề tài phát hiện đột biến khối lượng giao dịch crypto.
Phạm vi và hành vi theo [đặc tả nghiệp vụ v1.0](../docs/product/dac-ta-nghiep-vu-v1.0.md).

## Đang có gì

Đợt 1 của đặc tả (mục 11.5): F1, F2 (chưa có công cụ vẽ), F3, F5.

| Màn | Đường dẫn | Nội dung |
|---|---|---|
| W-MON-01 Giám sát trực tiếp | `/` | Bốn số tổng quan, lịch nhiệt z-score theo phút, bảng cảnh báo |
| W-CHT-01 Biểu đồ một cặp | `/chart/BTCUSDT` | Nến 1m, 5m, 15m, 1h, khối lượng, tỷ lệ mua chủ động, điểm đánh dấu cảnh báo |
| W-CHT-02 Chọn chỉ báo | nút "Chỉ báo" | MA, EMA, BOLL, VOL, RSI, MACD, tỷ lệ mua chủ động |
| W-CHT-03 Chi tiết sự kiện | thẻ "Sự kiện" | Chỉ số của nến được chọn |

## Dữ liệu

Chưa có Backend web nên màn chạy bằng nguồn giả lập sinh ngay trong trình duyệt
(`src/lib/mock/`), đóng vai Speed: nến 1 phút, bảng chỉ số, quy tắc mặc định, cảnh báo.
Thanh trên luôn hiện nhãn "Dữ liệu giả lập". Đây không phải dữ liệu thị trường.

Mọi màn lấy dữ liệu qua interface `Feed` trong `src/lib/feed.ts`. Khi có Backend web,
viết một bản `Feed` gọi API thật và đổi dòng `export const feed` trong file đó.

## Chạy

Cần Node 20.19 trở lên.

```bash
npm install
npm run dev      # mở http://localhost:5173
npm test         # test quy tắc mặc định và gộp nến
npm run lint
npm run build
```

## Công nghệ

React, Vite, TypeScript, Tailwind CSS, shadcn/ui (quyết định D11), KLineCharts cho biểu đồ nến.
