# Phân tích sản phẩm: Phát hiện đột biến khối lượng giao dịch crypto

Ngày: 2026-12-21 · Vai trò: BA · Trạng thái: bản nháp, đã chốt một phần (mục 0)

Nguồn đối chiếu: `crawler/binance_crawler.py`, `crawler/data/binance_sample.jsonl` (nhánh `develop`),
speed layer trên nhánh `feat/speed-layer` (chưa merge). Batch layer chưa có code.

## 0. Quyết định đã chốt

| # | Chủ đề | Quyết định |
| --- | --- | --- |
| D1 | Người dùng | Phục vụ cả trader và nhà phân tích. Thứ tự làm theo mục 9 |
| D2 | Cặp theo dõi | Top 10–20 cặp USDT theo khối lượng trên Binance Spot |
| D3 | Giao diện cho người dùng cuối | **Web tự viết**, không dùng Grafana/Kibana làm giao diện sản phẩm. Lý do: cần chỉ báo kỹ thuật, công cụ vẽ (vùng, đường) và tương tác như trên sàn, chịu tải nhiều người dùng |
| D4 | Định nghĩa đột biến | Quy tắc mặc định (z-score) + **hướng Mua/Bán** + **kiểu Đám đông/Lệnh lớn** + **người dùng tự định nghĩa quy tắc** |
| D5 | Spark MLlib | Trong phạm vi, 4 bài toán: phát hiện bất thường (Isolation Forest hoặc Random Forest), phân loại tăng/giảm (GBT), phân cụm coin theo biến động (K-Means), dự báo bằng hồi quy |
| D6 | Tải | Khoảng 100 người dùng xem cùng lúc |
| D7 | Đăng nhập | Tài khoản đơn giản (tên đăng nhập, mật khẩu); quy tắc và bản vẽ lưu trên server |
| D8 | Dự báo hồi quy (M4a, M4b) | Dự báo **cả khối lượng và giá** |
| D9 | Khung GBT (M2) | Dự đoán giá tăng hay giảm sau **15 phút** |
| D10 | Grafana nội bộ | Nhóm dùng Grafana để giám sát hệ thống (observability, mục 7.4). Không phải giao diện cho người dùng cuối |
| D11 | Design system | **shadcn/ui** với token riêng cho giao dịch: nền tối, chữ Inter 13px, số dùng JetBrains Mono (Geist Mono thiếu dấu tiếng Việt), bo góc 8, xanh là tăng và đỏ là giảm. Chọn sau khi so sánh bốn màn mẫu với IBM Carbon và Ant Design trên Figma |

Còn một mục phải chốt: mục 10.

## 1. Vấn đề và giá trị

Khối lượng giao dịch tăng đột ngột thường đi cùng biến động giá mạnh: tin tức, cá voi gom hoặc xả,
pump & dump. Nhưng nhìn cột khối lượng thô thì khó biết "cao" là cao so với cái gì:
1 triệu USDT trong một phút có thể bình thường với BTC giờ cao điểm nhưng bất thường với
một altcoin lúc 3 giờ sáng.

Sản phẩm trả lời ba câu hỏi:

1. **Cặp nào đang có khối lượng bất thường ngay lúc này?** (speed layer)
2. **Đột biến đó do ai và theo hướng nào?** Bên mua hay bên bán chủ động, nhiều lệnh nhỏ hay vài lệnh lớn.
3. **Trong quá khứ, đột biến kiểu này xảy ra bao lâu một lần và giá thường đi đâu sau đó?** (batch layer)

Câu 1 là cảnh báo, câu 2 là giải thích, câu 3 giúp người dùng quyết định có nên tin cảnh báo không.

## 2. Người dùng mục tiêu

| Persona | Nhu cầu | Chấp nhận độ trễ | Màn hình chính |
| --- | --- | --- | --- |
| Trader ngắn hạn | Biết sớm cặp nào đang "nóng", tự đặt quy tắc cảnh báo theo cách mình giao dịch, phân tích kỹ thuật trên biểu đồ | Khoảng 1 phút | Giám sát trực tiếp, biểu đồ, quy tắc của tôi |
| Nhà phân tích thị trường | Thống kê đột biến theo giờ và theo cặp; đột biến có dẫn tới biến động giá không; nhóm coin theo mức biến động | Theo ngày | Lịch sử và thống kê, mô hình |

Với đồ án, hội đồng chấm là người xem thực tế: cần demo chạy trực tiếp và thấy rõ phần nào đến từ
speed, phần nào đến từ batch, phần nào đến từ Spark MLlib.

## 3. Dữ liệu cung cấp được gì

| Loại bản ghi | Trường chính | Chỉ số dẫn xuất được | Giới hạn hiện tại |
| --- | --- | --- | --- |
| `kline` (nến 1 phút) | OHLC, `base_volume`, `quote_volume`, `trade_count`, `taker_buy_base_volume`, `taker_buy_quote_volume` | Khối lượng theo USDT; z-score hoặc bội số so với mức thường; tỷ lệ mua chủ động = `taker_buy_quote_volume / quote_volume`; quy mô lệnh trung bình = `quote_volume / trade_count`; return, biên độ high-low; mọi chỉ báo kỹ thuật dựa trên OHLCV | REST lấy được lịch sử qua `--start/--end`, tối đa 1000 nến mỗi lần gọi, nên batch backfill được |
| `trade` (từng lần khớp) | `price`, `quantity`, `quote_quantity`, `buyer_is_maker`, `trade_time_ms` | Bên chủ động (`buyer_is_maker = false` là mua chủ động); lệnh cá voi; phân phối quy mô lệnh; chênh lệch khối lượng mua-bán cộng dồn (CVD) | REST chỉ trả tối đa 1000 giao dịch gần nhất. Muốn có lịch sử phải chạy WebSocket liên tục hoặc tải file lưu trữ của Binance |
| `order_book` (sổ lệnh) | 5 mức giá mỗi bên (mặc định) | Spread, độ sâu, mất cân bằng mua-bán | Chỉ là ảnh chụp tại lúc chạy crawler, chưa có chuỗi thời gian |

### Ví dụ từ sample: BTCUSDT, ngày 16/12/2026 (UTC)

| Phút (UTC) | Khối lượng (USDT) | Số lệnh | Quy mô lệnh TB (USDT) | Tỷ lệ mua chủ động |
| --- | ---: | ---: | ---: | ---: |
| 02:13 | 261,615 | 3,697 | 71 | 33% |
| 02:14 | 482,911 | 3,061 | 158 | 33% |
| 02:15 | 523,756 | 3,217 | 163 | 22% |
| **02:16** | **1,182,925** | **3,846** | **308** | **81%** |
| 02:17 (chưa đóng) | 125,496 | 1,374 | 91 | 58% |

Phút 02:16 khối lượng gấp khoảng 2,3 lần phút trước, nhưng số lệnh chỉ tăng khoảng 20%.
Quy mô lệnh trung bình gần gấp đôi và 81% là mua chủ động: đột biến đến từ một số ít
**lệnh mua lớn**, không phải đám đông. Năm nến không đủ để kết luận thống kê; bảng chỉ để minh họa.

Nến cuối chưa đóng lúc crawl. Giao diện phải phân biệt nến đang chạy với nến đã chốt, và cảnh báo
chỉ dựa trên nến đã chốt (speed layer đã làm đúng điều này).

## 4. Định nghĩa đột biến

### 4.1. Quy tắc mặc định của hệ thống

Dùng cho bảng cảnh báo chung, lịch sử và thống kê, để mọi người cùng nhìn một bộ số liệu.

- **Phát hiện:** z-score của log khối lượng USDT nến 1 phút so với 60 nến gần nhất, ngưỡng 3,
  cần ít nhất 20 nến lịch sử. Mức `medium` khi z ≥ 3, `high` khi z ≥ 6. Speed layer đã làm phần này.
- **Hướng (mới):** Mua khi tỷ lệ mua chủ động ≥ 60% và giá tăng; Bán khi ≤ 40% và giá giảm;
  Hai chiều với các trường hợp còn lại. Ngưỡng 60/40 cần hiệu chỉnh bằng dữ liệu thật.
  Hiện cảnh báo `VOLUME_SPIKE` có `direction = null`, speed layer cần bổ sung.
- **Kiểu (mới):** Đám đông khi số lệnh tăng mạnh hơn quy mô lệnh trung bình; Lệnh lớn khi ngược lại.
  So sánh theo bội số so với trung bình 60 nến, như ví dụ 02:16 ở trên.

Batch tính lại lịch sử bằng **đúng quy tắc này** để số liệu trực tiếp và lịch sử khớp nhau.

### 4.2. Quy tắc do người dùng tự định nghĩa

Người dùng ghép các điều kiện trên **bảng chỉ số của từng nến 1 phút đã chốt**:

| Chỉ số | Ví dụ điều kiện |
| --- | --- |
| `volume_z` (z-score khối lượng) | ≥ 2,5 |
| `volume_ratio` (gấp bao nhiêu lần trung bình 60 nến) | ≥ 4 |
| `quote_volume` (USDT) | ≥ 1.000.000 |
| `taker_buy_ratio` | ≥ 0,7 |
| `avg_trade_size_ratio`, `trade_count_ratio` | quy mô lệnh TB tăng ≥ 2 lần |
| `return_pct`, `return_z` | giá tăng ≥ 0,5% |
| `anomaly_score` (từ mô hình, mục 5.3) | ≥ 0,8 |
| `volume_vs_forecast` (từ mô hình dự báo, mục 5.3) | ≥ 3 lần dự báo |

Một quy tắc gồm: các điều kiện nối bằng VÀ/HOẶC, danh sách cặp (hoặc một nhóm cặp từ K-Means),
thời gian chờ giữa hai lần báo (cooldown), cách nhận thông báo. Có sẵn quy tắc mẫu (mặc định,
"chỉ lệnh mua lớn", "đám đông bán tháo") để người dùng sửa thay vì làm từ đầu.

**Hệ quả kỹ thuật:** không chạy một job Spark cho mỗi quy tắc. Speed phát bảng chỉ số cho **mọi nến
đã chốt** (không chỉ khi có cảnh báo); một dịch vụ đánh giá quy tắc ở backend so từng nến mới với
các quy tắc đang bật. Với 20 cặp và mỗi phút 20 nến, chi phí này nhỏ.

Batch dùng cùng bảng chỉ số lịch sử để **chạy thử quy tắc trên quá khứ** (backtest): "quy tắc này trong
30 ngày qua báo bao nhiêu lần, giá sau 15 phút đi thế nào". Đây là cầu nối giữa trader và nhà phân tích.

## 5. Danh sách tính năng

Ưu tiên theo MoSCoW: **Must** bắt buộc cho bản demo, **Should** nên có, **Could** nếu còn thời gian,
**Won't** không làm ở giai đoạn này.

### 5.1. Giám sát và biểu đồ

| ID | Tính năng | Câu hỏi người dùng | Cách hiển thị | Nguồn dữ liệu | Ưu tiên |
| --- | --- | --- | --- | --- | --- |
| F1 | Bảng cảnh báo trực tiếp | Cặp nào vừa đột biến? | Danh sách cảnh báo mới nhất, đẩy về trình duyệt ngay khi có; màu theo mức độ; hướng, kiểu | Speed | Must |
| F2 | Biểu đồ giao dịch tương tác | Đột biến nằm ở đâu so với giá? | Nến, khối lượng, điểm đánh dấu đột biến, dải mức thường; chỉ báo kỹ thuật (MA, EMA, BOLL, RSI, MACD, VOL...); công cụ vẽ (đường xu hướng, đường ngang, vùng chữ nhật, Fibonacci); đổi khung 1m/5m/15m/1h | Speed (gần đây) + Batch (lịch sử) | Must |
| F3 | Chi tiết một sự kiện | Ai gây ra, theo hướng nào? | Thẻ chỉ số: z-score, gấp bao nhiêu lần, tỷ lệ mua chủ động, quy mô lệnh TB, số lệnh; biểu đồ ±30 phút | Speed | Must |
| F4 | Tổng quan thị trường | Toàn thị trường đang thế nào? | Lịch nhiệt cặp × phút theo z-score, nhóm theo cụm K-Means | Speed + M3 | Must |
| F5 | Áp lực mua-bán | Bên nào đang chủ động? | Tỷ lệ mua chủ động hoặc CVD dưới biểu đồ nến | Speed | Should |
| F6 | Giao dịch cá voi | Có lệnh lớn bất thường không? | Điểm trên biểu đồ: thời gian × giá trị lệnh, màu mua/bán | Speed: cảnh báo `WHALE` | Should |
| F7 | Lưu bản vẽ trên biểu đồ | Lần sau mở lại còn vùng tôi đã vẽ không? | Lưu theo người dùng và theo cặp | Backend | Should |

### 5.2. Quy tắc cảnh báo của người dùng

| ID | Tính năng | Cách hiển thị | Ưu tiên |
| --- | --- | --- | --- |
| R1 | Tạo, sửa, bật/tắt quy tắc | Form ghép điều kiện (mục 4.2), quy tắc mẫu | Must |
| R2 | Bảng cảnh báo của tôi | Như F1 nhưng chỉ các cảnh báo khớp quy tắc của người dùng | Must |
| R3 | Chạy thử quy tắc trên lịch sử | Số lần báo trong 30 ngày, đánh dấu trên biểu đồ, phân phối return sau 5/15/60 phút | Should |
| R4 | Thông báo ra ngoài (Telegram, email) | Gửi khi quy tắc khớp, kể cả khi không mở web | Could |

### 5.3. Spark MLlib

Mỗi mô hình phải ra một thứ người dùng nhìn thấy được. Batch huấn luyện, speed hoặc batch chấm điểm.

| ID | Bài toán | Đầu vào | Kết quả cho người dùng | Chấm điểm ở | Ưu tiên |
| --- | --- | --- | --- | --- | --- |
| M1 | Phát hiện bất thường: Isolation Forest (không cần nhãn) hoặc Random Forest (cần nhãn) | Bảng chỉ số nến (mục 4.2) | `anomaly_score` trên mỗi nến: điểm đánh dấu thứ hai trên biểu đồ, so với quy tắc z-score; dùng được trong quy tắc người dùng | Speed | Must |
| M2 | Phân loại trạng thái tăng/giảm: GBT Classifier | Chỉ số nến + chỉ báo kỹ thuật | Xác suất giá tăng sau 15 phút trên trang biểu đồ, kèm độ chính xác của mô hình. Nhãn huấn luyện: giá đóng cửa 15 phút sau cao hơn giá hiện tại | Speed | Must |
| M3 | Phân cụm coin theo biến động: K-Means | Độ lệch chuẩn return, khối lượng TB, tần suất đột biến theo ngày | Nhóm coin (ví dụ: ổn định, trung bình, biến động mạnh) trong tổng quan thị trường; chọn cả nhóm khi tạo quy tắc | Batch, mỗi ngày | Must |
| M4a | Dự báo khối lượng bằng hồi quy | Khối lượng các nến trước, giờ trong ngày | Dải "khối lượng dự kiến" trên biểu đồ; `volume_vs_forecast` dùng trong quy tắc người dùng. Gắn thẳng với đề tài | Speed | Must |
| M4b | Dự báo giá bằng hồi quy | Giá và chỉ số các nến trước | Đường giá dự báo kèm dải sai số trên biểu đồ | Speed | Must |
| M5 | Trang đánh giá mô hình | | Chỉ số đánh giá của từng mô hình (AUC, độ chính xác, RMSE, silhouette), ngày huấn luyện | Batch | Should |

Lưu ý cho từng mô hình:

- **M1:** Spark MLlib không có sẵn Isolation Forest. Thư viện ngoài của LinkedIn
  (`com.linkedin.isolation-forest`) có bản cho Spark 4.1, nhưng speed layer đang dùng PySpark 4.3.0,
  cần kiểm tra tương thích trước. Nếu không dùng được thì chuyển sang Random Forest. Khi đó cần nhãn,
  ví dụ "nến đột biến kéo theo biến động giá lớn trong 15 phút".
- **M2:** dự đoán hướng giá ngắn hạn thường chỉ nhỉnh hơn đoán ngẫu nhiên một chút. Giao diện phải hiện
  độ chính xác thật trên tập kiểm tra và ghi rõ không phải khuyến nghị đầu tư.
- **M3:** với 10–20 cặp, số điểm dữ liệu ít; chọn số cụm nhỏ (3 cụm).
- **M4b:** dự báo giá ngắn hạn thường sai nhiều. Hiển thị kèm sai số (RMSE trên tập kiểm tra) và so với
  cách dự báo ngây thơ "giá tiếp theo bằng giá hiện tại"; nếu mô hình không hơn cách đó thì phải ghi rõ.
  Cùng lưu ý không phải khuyến nghị đầu tư như M2.

### 5.4. Lịch sử và thống kê (batch)

| ID | Tính năng | Câu hỏi người dùng | Cách hiển thị | Ưu tiên |
| --- | --- | --- | --- | --- |
| H1 | Lịch sử và thống kê đột biến | Bao lâu xảy ra một lần, giờ nào hay xảy ra? | Lịch nhiệt giờ × thứ, số đột biến theo cặp, bảng tra cứu | Must |
| H2 | Diễn biến giá sau đột biến | Cảnh báo có đáng tin không? | Phân phối return 5, 15, 60 phút sau đột biến, tách theo hướng và kiểu | Should |
| H3 | Hồ sơ khối lượng theo giờ | Mức thường của giờ này là bao nhiêu? | Cột 24 giờ, trung vị và p95 | Could |

### 5.5. Không làm ở giai đoạn này

Độ sâu sổ lệnh theo thời gian (chỉ có ảnh chụp), tin tức (chưa có nguồn), gợi ý mua bán,
giao dịch tự động, nhiều sàn.

## 6. Màn hình đề xuất

```text
Trang 1: Giám sát trực tiếp                                     [đẩy dữ liệu trực tiếp]
┌────────────┬────────────┬────────────┬────────────────────┐
│ Cảnh báo   │ Cặp nóng   │ Khối lượng │ Cá voi             │
│ hôm nay 12 │ nhất: SOL  │ 24h (USDT) │ 1 giờ qua: 3       │
└────────────┴────────────┴────────────┴────────────────────┘
┌───────────────────────────────┬───────────────────────────┐
│ F4 Lịch nhiệt cặp × phút      │ F1 / R2 Cảnh báo          │
│    nhóm theo cụm K-Means      │ [Tất cả | Của tôi]        │
│                               │ 02:16 BTC z=6.2 ▲ lệnh lớn│
│                               │ 02:09 ETH z=3.4 ▼ đám đông│
└───────────────────────────────┴───────────────────────────┘

Trang 2: Biểu đồ một cặp
┌ [1m 5m 15m 1h] [Chỉ báo ▾] [Vẽ: ─ ╱ ▭ Fib] ──────┬───────────────┐
│  Nến + MA/BOLL         ▲ đột biến  ◆ bất thường(M1) │ Xác suất tăng │
│  ░░ dải khối lượng dự kiến (M4a) ┄ giá dự báo (M4b) │ 15 phút: 58%  │
│  ▂▃▅▂▃█▂ khối lượng                                 │ (M2, đúng 54%)│
│  ── tỷ lệ mua chủ động (F5)                         │ Cụm: biến động│
└─────────────────────────────────────────────────────┴───────────────┘
  Bấm vào một điểm ▲ → F3 chi tiết sự kiện, kèm H2 "đột biến tương tự trước đây"

Trang 3: Quy tắc của tôi
  Danh sách quy tắc [bật/tắt] · Form ghép điều kiện · [Chạy thử 30 ngày] → R3

Trang 4: Lịch sử và thống kê (batch)
  H1 lịch nhiệt giờ × thứ · H2 phân phối return · bảng tra cứu sự kiện

Trang 5: Mô hình (M5)
  Chỉ số đánh giá từng mô hình · ngày huấn luyện · cụm coin hiện tại
```

## 7. Dữ liệu cần từ từng lớp

### 7.1. Speed layer (đã có trên `feat/speed-layer`)

Đã có: `crypto_speed_metrics` (nến 1m/5m, VWAP, `taker_buy_ratio`), `crypto_speed_alerts`
(`WHALE`, `VOLUME_SPIKE`, `PRICE_SPIKE`, `ML_PUMP_DUMP`), upsert theo `id`/`alert_id`.

Cần bổ sung:

1. Hướng và kiểu trong `VOLUME_SPIKE` (mục 4.1).
2. Topic mới phát **bảng chỉ số cho mọi nến 1 phút đã chốt**: các chỉ số ở mục 4.2, gồm cả
   `anomaly_score` (M1), xác suất tăng (M2), khối lượng và giá dự báo (M4a, M4b). Đây là đầu vào cho
   quy tắc người dùng và biểu đồ.
3. Chấm điểm M1, M2, M4a, M4b bằng mô hình batch huấn luyện (speed đã có chỗ gắn `PipelineModel`).

### 7.2. Batch layer (chưa có)

| Bảng | Khóa | Nội dung | Phục vụ |
| --- | --- | --- | --- |
| `ohlcv_1m` | symbol, open_time | Nến lịch sử backfill từ REST cho 10–20 cặp | F2, H1 |
| `bar_features` | symbol, open_time | Bảng chỉ số mục 4.2 tính trên lịch sử, cùng công thức với speed | R3, huấn luyện M1, M2, M4a, M4b |
| `spike_events` | symbol, open_time | Đột biến theo quy tắc mặc định, kèm hướng, kiểu, return sau 5/15/60 phút | H1, H2 |
| `coin_clusters` | symbol, ngày | Cụm K-Means và các chỉ số đầu vào | F4, M3, R1 |
| `model_registry` | tên mô hình, phiên bản | Đường dẫn mô hình, ngày huấn luyện, chỉ số đánh giá | M5, speed nạp mô hình |
| `volume_baseline` | symbol, giờ trong ngày | Trung vị, p95 khối lượng 14–30 ngày | H3 |

### 7.3. Backend web (mới)

- API đọc nến, chỉ số, cảnh báo, thống kê từ serving DB; đẩy cảnh báo và nến mới về trình duyệt
  qua WebSocket.
- Dịch vụ đánh giá quy tắc người dùng trên từng nến mới (mục 4.2).
- Tài khoản đơn giản: đăng ký, đăng nhập bằng tên đăng nhập và mật khẩu (lưu dạng băm, không lưu
  mật khẩu gốc). Lưu quy tắc và bản vẽ biểu đồ theo tài khoản.
- Thư viện biểu đồ: cần nến, chỉ báo và công cụ vẽ có sẵn. Hai ứng viên mã nguồn mở:
  KLineChart (có sẵn chỉ báo và công cụ vẽ) và TradingView Lightweight Charts (nhẹ, nhưng công cụ vẽ
  phải thêm bằng plugin). Nhóm kỹ thuật chọn sau khi làm thử.

### 7.4. Grafana nội bộ: giám sát hệ thống (observability)

Người dùng là thành viên nhóm. Mục đích là biết pipeline có chạy đúng không và hỏng ở khâu nào.
Grafana không dùng để trình bày dữ liệu thị trường; đó là việc của web.

| Thành phần | Cần theo dõi | Dấu hiệu có vấn đề |
| --- | --- | --- |
| Crawl | Số bản ghi mỗi phút theo cặp, số lỗi, số lần bị Binance giới hạn (HTTP 429), số lần mất kết nối WebSocket | Một cặp ngừng có dữ liệu |
| Kafka | Số tin mỗi giây theo topic, độ trễ của consumer (lag) | Lag tăng liên tục |
| Speed | Thời gian xử lý mỗi micro-batch so với chu kỳ 5 giây, số dòng vào mỗi giây, độ trễ từ lúc nến đóng tới lúc có cảnh báo | Micro-batch chạy lâu hơn chu kỳ |
| Batch | Lần chạy gần nhất thành công hay thất bại, thời lượng, số dòng ghi ra, ngày huấn luyện từng mô hình | Job thất bại, mô hình quá cũ |
| Redis, serving DB | Bộ nhớ, dung lượng, độ trễ truy vấn | Gần đầy, truy vấn chậm dần |
| Backend web | Số kết nối WebSocket, số yêu cầu mỗi giây, độ trễ, tỷ lệ lỗi, thời gian đánh giá quy tắc người dùng | Gần mức 100 kết nối (D6), tỷ lệ lỗi tăng |
| Đầu ra | Tuổi của nến mới nhất theo cặp, số cảnh báo mỗi giờ theo loại | Cảnh báo tăng vọt, hoặc bằng 0 kéo dài |

Các bảng này cũng là cách đo yêu cầu ở mục 8 (cảnh báo không quá 1 phút sau khi nến đóng,
chịu 100 người dùng).

Nguồn số liệu do nhóm kỹ thuật chọn. Đề xuất: mỗi thành phần xuất số liệu vận hành cho Prometheus,
Grafana đọc Prometheus. Grafana không đọc serving DB nên không ràng buộc Q1 (mục 10).

## 8. Yêu cầu phi chức năng (đề xuất, cần chốt)

- Cảnh báo hiện trên web không quá 1 phút sau khi nến đóng.
- Không có cảnh báo trùng (upsert theo `alert_id`).
- Quy tắc mặc định không quá khoảng 10 cảnh báo mỗi cặp mỗi ngày.
- Trang tải trong 3 giây; biểu đồ 1 ngày nến 1 phút (1440 nến) hiển thị mượt.
- Chịu được khoảng 100 người dùng xem cùng lúc với một bản backend. Trình duyệt không truy vấn
  thẳng DB: backend đọc một lần rồi phát cho mọi người đang xem cùng cặp, dữ liệu nóng giữ trong Redis.
  Kiểm thử tải với 100 kết nối WebSocket trước khi demo.

## 9. Thứ tự làm

1. **Đợt 1, cho trader:** F1, F2 (nến, khối lượng, chỉ báo cơ bản), F3, F5 trên dữ liệu giả lập của speed.
2. **Đợt 2, batch và mô hình:** backfill lịch sử, H1, M3, M4a, M1, M2, M4b, M5.
3. **Đợt 3, quy tắc người dùng:** đăng nhập, R1, R2, R3, công cụ vẽ và lưu bản vẽ (F2, F7).
4. **Đợt 4, hoàn thiện:** F4, F6, H2, R4, H3.

## 10. Còn phải chốt

| # | Câu hỏi | Ai chốt | Ảnh hưởng |
| --- | --- | --- | --- |
| Q1 | Serving DB: Elasticsearch hay MongoDB? Giờ đã dùng web tự viết, cả hai đều được | Nhóm kỹ thuật, theo yêu cầu ở mục 8 | Chặn mọi tính năng |

## 11. Phụ thuộc và rủi ro

| Vấn đề | Ảnh hưởng | Đề xuất |
| --- | --- | --- |
| Chưa chốt serving DB | Chặn mọi tính năng | Chốt Q1 trước tiên |
| Chưa có producer WebSocket đưa giao dịch vào Kafka | Speed chỉ chạy được với dữ liệu giả lập | Demo đợt 1 bằng `speed_layer.tools.synthetic_trades` |
| Web tự viết tốn công hơn nhiều so với Grafana | Đợt 1 chậm hơn | Dùng thư viện biểu đồ có sẵn chỉ báo và công cụ vẽ, không tự vẽ |
| Isolation Forest không có sẵn trong MLlib | M1 có thể phải đổi thuật toán | Kiểm tra thư viện LinkedIn với PySpark 4.3 sớm; dự phòng Random Forest |
| Mô hình cần dữ liệu dài ngày | Chưa huấn luyện được với sample 22 dòng | Backfill ít nhất 30 ngày nến 1 phút cho 10–20 cặp |
| REST `trades` không có lịch sử | F6 chỉ có dữ liệu từ lúc bật WebSocket | Chạy WebSocket sớm để tích lũy |
| Quy tắc người dùng quá lỏng | Báo liên tục, tốn tài nguyên | Bắt buộc cooldown, giới hạn số quy tắc mỗi người |
| Ngưỡng z = 3 và 60/40 chưa kiểm định | Có thể quá nhiều hoặc quá ít cảnh báo | Dùng H1, H2, R3 để hiệu chỉnh |
