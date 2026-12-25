# Đặc tả nghiệp vụ Spikelens — phiên bản 1.0

| | |
| --- | --- |
| **Phiên bản** | 1.0 — ngày 2026-12-24. Thay bản phân tích sản phẩm `docs/product/product-analysis.md`; bản đó chỉ còn trong lịch sử Git |
| **Sản phẩm** | Spikelens: web phát hiện và giải thích đột biến khối lượng giao dịch crypto trên Binance Spot |
| **Phạm vi** | Bản demo đồ án: 10–20 cặp USDT, kiến trúc Lambda (Crawl, Batch, Speed, Serving, Visualization), làm trong bốn đợt (chương 11) |
| **Trạng thái** | Bản chốt. Mọi luật trong tài liệu dẫn mã quyết định ở chương 14 |
| **Thứ bậc nguồn** | Quyết định (chương 14) > đặc tả này > thiết kế kỹ thuật của từng lớp > Figma |
| **Độc lập với Figma** | Tài liệu tự định nghĩa màn và luồng bằng chữ. Figma là bản vẽ của tài liệu này; khi hai bên lệch nhau thì sửa Figma |

## 0. Cách dùng tài liệu

### 0.1 Ai đọc phần nào

| Người đọc | Đọc |
| --- | --- |
| Cả nhóm, giảng viên | Chương 1 (phạm vi), chương 14 (quyết định và rủi ro đã chấp nhận) |
| Người làm Crawl | Mục 4.1, 6.1, 7.1 |
| Người làm Speed | Chương 5, mục 6.1, 7.2, chương 8, 9 |
| Người làm Batch | Chương 5, mục 6.2, 7.3, chương 8, 9 |
| Người làm Backend web và giao diện | Chương 2, 3, mục 6.3, 6.4, 7.4, chương 10 |
| Người kiểm thử, người chuẩn bị demo | Chương 12 (kịch bản nghiệm thu), chương 10 (mục tiêu nghiệm thu) |

### 0.2 Quan hệ với các tài liệu khác

- **Thiết kế kỹ thuật của từng lớp** (ví dụ `docs/superpowers/specs/2026-12-18-speed-layer-design.md` trên nhánh Speed) đi sâu
  hơn: schema, tên topic, tham số, thư viện. Nếu thiết kế kỹ thuật nói khác tài liệu này thì sửa thiết kế
  hoặc ra quyết định mới ở chương 14, không để hai bản lệch nhau.
- **Tài liệu này không chọn công nghệ.** Kho phục vụ, thư viện biểu đồ và nguồn số liệu vận hành do thiết kế
  kỹ thuật chọn, miễn đáp ứng hợp đồng ở chương 7 và mục tiêu ở chương 10 (D13).
- **Figma** (file `Bigdata_Stock`, trang "A · shadcn/ui" và "Thư viện · Component") là bản vẽ của danh mục màn
  ở chương 3. Tài liệu này không chứa hình vẽ màn.
- **Quy tắc làm việc của repo** nằm ở `rules/`. Tài liệu này không nhắc lại.

### 0.3 Ký hiệu

| Ký hiệu | Nghĩa |
| --- | --- |
| `D1`…`D14` | Mã quyết định, tra ở mục 14.1 |
| `A1`…`A3`, `HT` | Mã actor (chương 2) |
| `W-…`, `G-…` | Mã màn: `W` là web Spikelens, `G` là Grafana nội bộ (chương 3) |
| `F`, `R`, `M`, `H` | Mã tính năng: giám sát và biểu đồ, quy tắc người dùng, mô hình học máy, lịch sử và thống kê (chương 11) |
| `AT-…` | Mã kịch bản nghiệm thu (chương 12) |
| Must · Should · Could | Mức ưu tiên: bắt buộc cho bản demo · nên có · làm nếu còn thời gian |
| Nến đã đóng | Nến 1 phút đã hết phút của nó. Nến của phút hiện tại gọi là nến đang chạy |

## 1. Phạm vi

### 1.1 Mục tiêu sản phẩm

Khối lượng giao dịch tăng đột ngột thường đi cùng biến động giá mạnh: tin tức, cá voi gom hoặc xả, pump & dump.
Nhìn cột khối lượng thô thì khó biết "cao" là cao so với cái gì: 1 triệu USDT trong một phút là bình thường
với BTC giờ cao điểm nhưng bất thường với một altcoin lúc 3 giờ sáng.

Spikelens trả lời ba câu hỏi:

1. **Cặp nào đang có khối lượng bất thường ngay lúc này?** Đây là phần cảnh báo, do Speed cấp.
2. **Đột biến đó do ai và theo hướng nào?** Bên mua hay bên bán chủ động, nhiều lệnh nhỏ hay vài lệnh lớn.
   Đây là phần giải thích.
3. **Trong quá khứ, đột biến kiểu này xảy ra bao lâu một lần và giá thường đi đâu sau đó?** Đây là phần giúp
   người dùng quyết định có tin cảnh báo không, do Batch cấp.

Sản phẩm chỉ cảnh báo và giải thích. Sản phẩm không khuyến nghị mua bán.

### 1.2 Trong và ngoài phạm vi

| Nhóm | Trong phạm vi | Ngoài phạm vi (lý do ở chương 13) |
| --- | --- | --- |
| Dữ liệu | Nến 1 phút và giao dịch từng lệnh của 10–20 cặp USDT có khối lượng lớn nhất trên Binance Spot (D2); lịch sử nến ít nhất 30 ngày | Sàn khác; độ sâu sổ lệnh theo thời gian; tin tức |
| Phát hiện | Quy tắc mặc định theo z-score, kèm hướng Mua/Bán và kiểu Đám đông/Lệnh lớn; quy tắc do người dùng tự ghép (D4) | Gợi ý mua bán; giao dịch tự động |
| Học máy | Bốn bài toán Spark MLlib: điểm bất thường, xác suất tăng sau 15 phút, phân cụm coin, dự báo khối lượng và giá (D5, D8, D9) | Mô hình ngoài Spark MLlib |
| Giao diện | Web tự viết, nền tối, khổ máy tính 1440 (D3, D11) | Bản di động; giao diện sáng; Grafana hoặc Kibana cho người dùng cuối |
| Tài khoản | Tên đăng nhập và mật khẩu; quy tắc và bản vẽ lưu theo tài khoản (D7) | Phân vai trò, quản trị người dùng, đăng nhập bằng bên thứ ba |
| Vận hành | Grafana nội bộ để nhóm giám sát pipeline (D10) | Cảnh báo vận hành tự động ra ngoài nhóm |

### 1.3 Bề mặt và người dùng

| Bề mặt | Người dùng | Việc chính |
| --- | --- | --- |
| Web Spikelens | A1 Khách · A2 Người dùng | Xem cảnh báo trực tiếp, phân tích trên biểu đồ, đặt quy tắc riêng, tra lịch sử và thống kê, xem kết quả mô hình |
| Grafana nội bộ | A3 Thành viên nhóm | Biết pipeline có chạy đúng không và hỏng ở khâu nào. Không trình bày dữ liệu thị trường |

## 2. Người dùng và quyền

### 2.1 Actor

| Mã | Actor | Mô tả | Chấp nhận độ trễ |
| --- | --- | --- | --- |
| A1 | Khách | Người mở web khi chưa đăng nhập, gồm cả hội đồng chấm khi xem demo | Khoảng 1 phút |
| A2 | Người dùng | Người đã đăng nhập. Có hai kiểu dùng: **trader ngắn hạn** cần biết sớm cặp nào đang nóng và tự đặt quy tắc theo cách mình giao dịch; **nhà phân tích thị trường** cần thống kê đột biến theo giờ, theo cặp và diễn biến giá sau đó. Hai kiểu dùng chung một loại tài khoản (D1) | Trader: khoảng 1 phút. Nhà phân tích: theo ngày |
| A3 | Thành viên nhóm | Người vận hành pipeline, dùng Grafana nội bộ | Vài giây với số liệu vận hành |
| HT | Hệ thống | Các lớp Crawl, Speed, Batch và Backend web khi tự chạy | — |

### 2.2 Quyền theo actor

| Việc | A1 Khách | A2 Người dùng |
| --- | --- | --- |
| Xem cảnh báo mặc định, lịch nhiệt, biểu đồ, lịch sử và thống kê, trang mô hình | Có | Có |
| Dùng chỉ báo và công cụ vẽ trên biểu đồ | Có, mất khi tải lại trang | Có, lưu theo tài khoản |
| Tạo, sửa, bật, tắt, xóa quy tắc; chạy thử quy tắc trên lịch sử | Không, chuyển tới màn Đăng nhập | Có, chỉ với quy tắc của mình |
| Xem cảnh báo theo quy tắc riêng (thẻ "Của tôi") | Không | Có, chỉ của mình |
| Sửa quy tắc mặc định của hệ thống | Không | Không |

Mọi tài khoản có quyền như nhau. Không ai xem được quy tắc, cảnh báo riêng hay bản vẽ của người khác.

## 3. Bề mặt, điều hướng và danh mục màn

### 3.1 Nguyên tắc chung cho mọi màn

- **Mỗi màn trả lời một câu hỏi công việc**, ghi ở cột "Trả lời câu hỏi" của danh mục màn.
- **Bốn trạng thái bắt buộc:** rỗng, đang tải, lỗi, mất kết nối trực tiếp. Khi mất kết nối, màn ghi rõ dữ liệu
  dừng lúc nào, tự nối lại và tải bù phần đã lỡ.
- **Nến đang chạy khác nến đã đóng** về cách hiển thị. Cảnh báo chỉ dựa trên nến đã đóng.
- **Thiếu dữ liệu thì nói thiếu.** Chưa đủ 20 nến lịch sử thì ghi "đang tích lũy dữ liệu"; chưa có mô hình thì ghi
  "chưa có mô hình". Không hiện số thay thế.
- **Kết quả mô hình luôn đi kèm độ chính xác** và dòng "không phải khuyến nghị đầu tư" (mục 9.2).
- **Màu và chữ theo D11:** nền tối, xanh là tăng, đỏ là giảm, số dùng phông đơn cách. Mức độ cảnh báo có màu riêng,
  không dùng lại xanh và đỏ của giá.
- **Thời gian** lưu theo UTC, hiển thị theo múi giờ của trình duyệt.

### 3.2 Điều hướng

Thanh trên cùng có năm mục: Giám sát, Biểu đồ, Quy tắc, Lịch sử, Mô hình; bên phải là tài khoản. Trang mở đầu là
Giám sát trực tiếp. Bấm vào một cảnh báo hoặc một ô của lịch nhiệt thì mở Biểu đồ một cặp tại đúng thời điểm đó.

### 3.3 Danh mục màn

| Mã | Màn | Trả lời câu hỏi | Nội dung chính | Tính năng | Ai vào |
| --- | --- | --- | --- | --- | --- |
| W-MON-01 | Giám sát trực tiếp | Cặp nào vừa đột biến, toàn thị trường đang thế nào? | Bốn số tổng quan (cảnh báo hôm nay, cặp nóng nhất, khối lượng 24 giờ, cá voi một giờ qua); lịch nhiệt cặp × phút theo z-score, nhóm theo cụm coin; bảng cảnh báo có hai thẻ "Tất cả" và "Của tôi" | F1, F4, F6, R2 | A1, A2 |
| W-CHT-01 | Biểu đồ một cặp | Đột biến nằm ở đâu so với giá? | Nến và khối lượng; điểm đánh dấu đột biến và điểm bất thường của mô hình; dải khối lượng dự kiến; đường giá dự báo; tỷ lệ mua chủ động; đổi khung 1m, 5m, 15m, 1h; công cụ vẽ; ô xác suất tăng 15 phút và cụm của cặp | F2, F5, F6, F7, M1, M2, M4a, M4b | A1, A2 |
| W-CHT-02 | Chọn chỉ báo (hộp thoại) | Tôi muốn xem thêm chỉ báo nào? | Danh sách chỉ báo kỹ thuật (MA, EMA, BOLL, RSI, MACD, VOL) và tham số của từng chỉ báo | F2 | A1, A2 |
| W-CHT-03 | Chi tiết sự kiện (ngăn bên của W-CHT-01) | Ai gây ra đột biến này, theo hướng nào, có đáng tin không? | Z-score, gấp bao nhiêu lần mức thường, tỷ lệ mua chủ động, quy mô lệnh trung bình, số lệnh; hướng và kiểu; diễn biến giá sau các đột biến tương tự trước đây | F3, H2 | A1, A2 |
| W-RUL-01 | Quy tắc của tôi | Tôi đang được báo theo điều kiện nào? | Danh sách quy tắc có công tắc bật, tắt; form ghép điều kiện; kết quả chạy thử 30 ngày | R1, R3 | A2 |
| W-RUL-02 | Quy tắc mẫu (hộp thoại) | Có mẫu nào gần với ý tôi không? | Ba mẫu: mặc định, "chỉ lệnh mua lớn", "đám đông bán tháo"; chọn một mẫu để sửa | R1 | A2 |
| W-HIS-01 | Lịch sử và thống kê | Đột biến xảy ra bao lâu một lần, giờ nào hay xảy ra, giá đi đâu sau đó? | Lịch nhiệt giờ × thứ; số đột biến theo cặp; phân phối biến động giá sau 5, 15, 60 phút tách theo hướng và kiểu; hồ sơ khối lượng theo giờ; bảng tra cứu sự kiện | H1, H2, H3 | A1, A2 |
| W-MDL-01 | Mô hình | Các mô hình đang chạy tốt tới đâu? | Mỗi mô hình một thẻ: chỉ số đánh giá, ngày huấn luyện, so sánh với cách dự báo đơn giản; bảng cụm coin hiện tại | M3, M5 | A1, A2 |
| W-ACC-01 | Đăng nhập | — | Tên đăng nhập, mật khẩu | D7 | A1 |
| W-ACC-02 | Đăng ký | — | Tên đăng nhập, mật khẩu, nhập lại mật khẩu | D7 | A1 |
| W-ACC-03 | Tài khoản | Tài khoản của tôi đang có gì? | Tên đăng nhập, đổi mật khẩu, số quy tắc và bản vẽ đang lưu, đăng xuất | D7 | A2 |
| G-OBS-01 | Giám sát pipeline (Grafana nội bộ) | Pipeline có chạy đúng không, hỏng ở khâu nào? | Số liệu vận hành theo từng thành phần (mục 10.3) | D10 | A3 |

## 4. Đối tượng dữ liệu và nguồn thẩm quyền

### 4.1 Các lớp và trách nhiệm

| Lớp | Trách nhiệm | Nguồn thẩm quyền của |
| --- | --- | --- |
| Crawl | Lấy nến và giao dịch từ Binance: luồng trực tiếp qua WebSocket, lịch sử qua REST | Dữ liệu thô từ sàn |
| Speed | Gom nến 1 phút và 5 phút từ giao dịch, tính bảng chỉ số, áp quy tắc mặc định, chấm điểm mô hình | Cảnh báo mặc định và bảng chỉ số của dữ liệu gần đây |
| Batch | Lưu lịch sử, tính lại bảng chỉ số và đột biến trên lịch sử, huấn luyện mô hình, phân cụm coin | Lịch sử, thống kê, mô hình |
| Kho phục vụ | Giữ dữ liệu của Speed và Batch ở dạng Backend web đọc nhanh | — |
| Backend web | Cấp dữ liệu cho trình duyệt, đẩy dữ liệu trực tiếp, đánh giá quy tắc người dùng, giữ tài khoản | Tài khoản, quy tắc người dùng, cảnh báo theo quy tắc, bản vẽ |
| Trình duyệt | Hiển thị và tương tác. Không tự tính chỉ số nghiệp vụ, không truy vấn thẳng kho dữ liệu | — |

### 4.2 Đối tượng dữ liệu

| Đối tượng | Khóa | Nội dung | Nguồn thẩm quyền | Độ tươi |
| --- | --- | --- | --- | --- |
| Giao dịch | Cặp, mã giao dịch | Giá, khối lượng, giá trị USDT, bên chủ động, thời điểm khớp | Crawl | Trực tiếp. Không có lịch sử trước lúc bật thu thập |
| Nến 1 phút | Cặp, phút mở | Mở, cao, thấp, đóng; khối lượng; giá trị USDT; số lệnh; giá trị mua chủ động | Speed (gần đây), Batch (lịch sử) | Vài giây sau khi nến đóng; lịch sử cập nhật mỗi ngày |
| Bảng chỉ số nến | Cặp, phút mở | Các chỉ số ở chương 8 cho mỗi nến đã đóng | Speed (gần đây), Batch (lịch sử), cùng công thức | Như nến |
| Cảnh báo mặc định | Mã cảnh báo | Loại, cặp, thời điểm, mức độ, hướng, kiểu, các chỉ số tại lúc phát | Speed | Không quá 60 giây sau khi nến đóng |
| Sự kiện đột biến lịch sử | Cặp, phút mở | Như cảnh báo mặc định, thêm biến động giá sau 5, 15, 60 phút | Batch | Mỗi ngày |
| Hồ sơ khối lượng theo giờ | Cặp, giờ trong ngày | Trung vị và phân vị 95 của khối lượng, tính trên 30 ngày | Batch | Mỗi ngày |
| Cụm coin | Cặp, ngày | Cụm của cặp và các chỉ số đã dùng để phân cụm | Batch | Mỗi ngày |
| Mô hình | Tên mô hình, phiên bản | Nơi lưu, ngày huấn luyện, chỉ số đánh giá, trạng thái | Batch | Mỗi lần huấn luyện |
| Quy tắc người dùng | Mã quy tắc | Chủ quy tắc, điều kiện, danh sách cặp hoặc cụm, cooldown, trạng thái | Backend web | Tức thì |
| Cảnh báo theo quy tắc | Mã quy tắc, cặp, phút mở | Quy tắc đã khớp, các chỉ số tại lúc phát | Backend web | Không quá 60 giây sau khi nến đóng |
| Tài khoản | Tên đăng nhập | Mật khẩu dạng băm, ngày tạo | Backend web | Tức thì |
| Bản vẽ biểu đồ | Tài khoản, cặp | Các hình người dùng đã vẽ và chỉ báo đang bật | Backend web | Tức thì |

## 5. Định nghĩa đột biến và luật bất biến

### 5.1 Quy tắc mặc định của hệ thống

Quy tắc mặc định dùng cho bảng cảnh báo chung, lịch sử và thống kê, để mọi người cùng nhìn một bộ số liệu (D4).

| Thuộc tính | Luật |
| --- | --- |
| Phát hiện | Tính `volume_z` của nến 1 phút vừa đóng so với 60 nến liền trước. Có đột biến khi `volume_z` ≥ 3. Cần ít nhất 20 nến lịch sử mới bắt đầu phát hiện |
| Mức độ | Vừa khi 3 ≤ `volume_z` < 6. Cao khi `volume_z` ≥ 6 |
| Hướng | **Mua** khi `taker_buy_ratio` ≥ 0,6 và giá tăng. **Bán** khi `taker_buy_ratio` ≤ 0,4 và giá giảm. **Hai chiều** trong các trường hợp còn lại |
| Kiểu | **Lệnh lớn** khi `avg_trade_size_ratio` ≥ `trade_count_ratio`: khối lượng tăng chủ yếu do lệnh to hơn. **Đám đông** khi ngược lại: khối lượng tăng chủ yếu do nhiều lệnh hơn |
| Cooldown | Cùng một cặp và cùng một loại cảnh báo, hai lần phát cách nhau ít nhất 5 phút |

Ngoài đột biến khối lượng, bảng cảnh báo chung còn hiện ba loại do Speed phát, mỗi loại có nhãn riêng:

| Loại | Nghĩa | Dùng ở |
| --- | --- | --- |
| `VOLUME_SPIKE` | Đột biến khối lượng theo quy tắc trên | F1, F3, F4, H1, H2 |
| `WHALE` | Một lệnh chủ động có giá trị từ 500.000 USDT trở lên; ngưỡng đặt riêng được cho từng cặp | F6 |
| `PRICE_SPIKE` | Biến động giá của nến có z-score từ 3 trở lên | F1 |
| `ML_PUMP_DUMP` | Mô hình M1 chấm nến có `anomaly_score` từ 0,8 trở lên | F1, M1 |

### 5.2 Quy tắc do người dùng tự định nghĩa

Một quy tắc gồm:

- **Điều kiện:** một hoặc nhiều phép so sánh trên các chỉ số ở chương 8, nối bằng VÀ hoặc HOẶC. Ví dụ:
  `volume_ratio` ≥ 4 VÀ `taker_buy_ratio` ≥ 0,7 VÀ `avg_trade_size_ratio` ≥ 2.
- **Phạm vi:** danh sách cặp, hoặc một cụm coin của M3.
- **Cooldown:** bắt buộc, ít nhất 1 phút, mặc định 5 phút.
- **Trạng thái:** đang bật hoặc đang tắt.

Mỗi tài khoản có tối đa 10 quy tắc đang bật. Người dùng bắt đầu từ một trong ba quy tắc mẫu (mặc định, "chỉ lệnh
mua lớn", "đám đông bán tháo") hoặc ghép từ đầu.

Trước khi bật, người dùng chạy thử quy tắc trên 30 ngày lịch sử (R3) để biết quy tắc báo bao nhiêu lần và giá
đi thế nào sau 5, 15, 60 phút. Đây là điểm nối giữa trader và nhà phân tích.

Quy tắc được đánh giá ở Backend web trên bảng chỉ số của từng nến đã đóng. Không chạy một job Spark cho mỗi quy tắc.

### 5.3 Vòng đời

| Đối tượng | Trạng thái | Chuyển trạng thái |
| --- | --- | --- |
| Nến | Đang chạy → Đã đóng | Hết phút của nến. Nến đã đóng không đổi nữa |
| Cảnh báo | Đã phát | Cảnh báo là bản ghi lịch sử: không sửa, không xóa, kể cả khi quy tắc sinh ra nó bị sửa hoặc xóa |
| Quy tắc người dùng | Đang tắt ↔ Đang bật → Đã xóa | Chủ quy tắc bật, tắt, xóa. Quy tắc mới tạo ở trạng thái đang tắt |
| Mô hình | Đã huấn luyện → Đang dùng → Đã thay | Batch huấn luyện xong thì ghi phiên bản mới; phiên bản mới thành "đang dùng" khi Speed nạp, phiên bản cũ thành "đã thay" |

### 5.4 Luật bất biến

1. **Chỉ nến đã đóng mới sinh cảnh báo.** Nến đang chạy chỉ để hiển thị.
2. **Một sự kiện, một cảnh báo.** Cảnh báo có khóa duy nhất và được ghi đè theo khóa, nên xử lý lại dữ liệu không
   tạo cảnh báo trùng.
3. **Speed và Batch dùng cùng công thức chỉ số và cùng quy tắc mặc định, kể cả cooldown.** Số đột biến trên màn
   trực tiếp và trên màn lịch sử của cùng một khoảng thời gian phải khớp nhau.
4. **Quy tắc mặc định là của hệ thống.** Người dùng không sửa được. Cảnh báo mặc định và cảnh báo theo quy tắc riêng
   nằm ở hai thẻ tách nhau.
5. **Mỗi mô hình có đúng một phiên bản đang dùng.** Chưa có phiên bản nào thì không chấm điểm và màn ghi "chưa có
   mô hình".
6. **Mọi thời điểm là thời điểm sự kiện trên sàn, theo UTC.** Không dùng thời điểm hệ thống xử lý để xếp thứ tự
   hay tính cooldown.
7. **Trình duyệt chỉ nói chuyện với Backend web.**

## 6. Luồng liên thông

### 6.1 Từ sàn đến cảnh báo trên màn

| # | Bước | Lớp | Bàn giao sang bước sau |
| --- | --- | --- | --- |
| 1 | Nhận giao dịch từng lệnh của các cặp đang theo dõi | Crawl | Luồng giao dịch `crypto_trades` |
| 2 | Chuẩn hóa, bỏ bản ghi trùng, chấp nhận giao dịch đến muộn tối đa 10 giây | Speed | Giao dịch sạch |
| 3 | Gom nến 1 phút và 5 phút | Speed | Nến và chỉ số tổng hợp `crypto_speed_metrics` |
| 4 | Với mỗi nến 1 phút đã đóng: tính bảng chỉ số, chấm điểm mô hình, áp quy tắc mặc định và cooldown | Speed | Bảng chỉ số nến; cảnh báo `crypto_speed_alerts` |
| 5 | Ghi vào kho phục vụ; đẩy nến, chỉ số và cảnh báo mới tới các trình duyệt đang mở | Backend web | Dữ liệu trực tiếp |
| 6 | Hiện cảnh báo ở W-MON-01, đánh dấu trên W-CHT-01 | Trình duyệt | — |

Từ lúc nến đóng tới lúc cảnh báo hiện trên màn không quá 60 giây (mục 10.1).

### 6.2 Từ lịch sử đến mô hình đang chạy

| # | Bước | Lớp | Bàn giao sang bước sau |
| --- | --- | --- | --- |
| 1 | Nạp lịch sử nến 1 phút, ít nhất 30 ngày cho mỗi cặp | Crawl, Batch | Nến lịch sử |
| 2 | Tính bảng chỉ số trên lịch sử, áp quy tắc mặc định, tính biến động giá sau 5, 15, 60 phút | Batch | Bảng chỉ số lịch sử; sự kiện đột biến lịch sử |
| 3 | Huấn luyện M1, M2, M4a, M4b; đánh giá trên tập kiểm tra | Batch | Phiên bản mô hình kèm chỉ số đánh giá |
| 4 | Mỗi ngày: phân cụm coin (M3), tính hồ sơ khối lượng theo giờ | Batch | Cụm coin; hồ sơ khối lượng |
| 5 | Nạp phiên bản mô hình mới nhất | Speed | Điểm mô hình trên mỗi nến đã đóng (bước 4 của luồng 6.1) |
| 6 | Hiện kết quả mô hình trên W-CHT-01 và chất lượng mô hình trên W-MDL-01 | Backend web, Trình duyệt | — |

### 6.3 Người dùng đặt quy tắc và nhận cảnh báo riêng

| # | Bước | Actor | Màn | Kết quả |
| --- | --- | --- | --- | --- |
| 1 | Đăng ký hoặc đăng nhập | A1 | W-ACC-02, W-ACC-01 | Thành A2 |
| 2 | Chọn một quy tắc mẫu hoặc ghép điều kiện từ đầu | A2 | W-RUL-02, W-RUL-01 | Quy tắc ở trạng thái đang tắt |
| 3 | Chạy thử trên 30 ngày lịch sử | A2 | W-RUL-01 | Số lần báo, phân phối biến động giá sau 5, 15, 60 phút |
| 4 | Bật quy tắc | A2 | W-RUL-01 | Quy tắc đang bật |
| 5 | Với mỗi nến đã đóng, so bảng chỉ số của nến với mọi quy tắc đang bật | HT | — | Cảnh báo theo quy tắc, sau khi áp cooldown |
| 6 | Xem cảnh báo ở thẻ "Của tôi" | A2 | W-MON-01 | — |
| 7 | Nhận thông báo qua Telegram hoặc email khi không mở web (R4) | A2 | — | — |

### 6.4 Từ một cảnh báo đến quyết định tin hay không

| # | Bước | Màn | Người dùng biết thêm |
| --- | --- | --- | --- |
| 1 | Thấy cảnh báo mới | W-MON-01 | Cặp nào, lúc nào, mức độ, hướng, kiểu |
| 2 | Bấm vào cảnh báo | W-CHT-01 | Đột biến nằm ở đâu so với giá, khối lượng dự kiến, điểm bất thường của mô hình |
| 3 | Mở chi tiết sự kiện | W-CHT-03 | Bên nào chủ động, lệnh to hay nhiều lệnh, các đột biến tương tự trước đây kéo theo giá thế nào |
| 4 | Tra thống kê dài hạn | W-HIS-01 | Cặp này đột biến bao lâu một lần, giờ nào hay xảy ra |

## 7. Hợp đồng giữa các lớp

Cột "Hiện trạng" ghi theo mã nguồn ngày 2026-12-24.

### 7.1 Crawl cấp cho Speed và Batch

| Nội dung | Cam kết | Hiện trạng |
| --- | --- | --- |
| Luồng giao dịch trực tiếp `crypto_trades` cho mọi cặp đang theo dõi | Không bỏ sót cặp. Được phép gửi trùng, Speed tự bỏ bản trùng | Phải làm. Trước khi có, Speed chạy bằng bộ phát dữ liệu giả lập `speed_layer.tools.synthetic_trades` |
| Lịch sử nến 1 phút, ít nhất 30 ngày cho mỗi cặp | Đủ phút, không thủng. Mỗi lần gọi REST lấy tối đa 1000 nến | Có sẵn công cụ lấy theo khoảng thời gian trong `crawler/binance_crawler.py` |

### 7.2 Speed cấp cho Backend web

| Nội dung | Cam kết | Hiện trạng |
| --- | --- | --- |
| Nến 1 phút, 5 phút và chỉ số tổng hợp (`crypto_speed_metrics`) | Ghi đè theo khóa | Đã có trên nhánh Speed |
| Cảnh báo (`crypto_speed_alerts`), bốn loại ở mục 5.1 | Ghi đè theo mã cảnh báo; đã áp cooldown | Đã có. Phải bổ sung hướng và kiểu cho `VOLUME_SPIKE` |
| Bảng chỉ số nến: một bản ghi cho **mỗi** nến 1 phút đã đóng của mỗi cặp, đủ các chỉ số ở chương 8 | Phát cả khi nến không có cảnh báo. Đây là đầu vào của quy tắc người dùng và của biểu đồ | Phải làm |
| Điểm của M1, M2, M4a, M4b trên mỗi nến đã đóng | Dùng phiên bản mô hình đang dùng; không có mô hình thì để trống | Đã có chỗ nạp mô hình. Phải nối đủ bốn mô hình |

### 7.3 Batch cấp cho Backend web và Speed

| Bảng | Khóa | Nội dung | Phục vụ |
| --- | --- | --- | --- |
| `ohlcv_1m` | Cặp, phút mở | Nến lịch sử | F2, H1 |
| `bar_features` | Cặp, phút mở | Bảng chỉ số trên lịch sử, cùng công thức với Speed | R3; huấn luyện M1, M2, M4a, M4b |
| `spike_events` | Cặp, phút mở | Đột biến theo quy tắc mặc định, kèm hướng, kiểu, biến động giá sau 5, 15, 60 phút | H1, H2, W-CHT-03 |
| `volume_baseline` | Cặp, giờ trong ngày | Trung vị và phân vị 95 của khối lượng trên 30 ngày | H3 |
| `coin_clusters` | Cặp, ngày | Cụm của cặp và chỉ số đầu vào | F4, M3, R1 |
| `model_registry` | Tên mô hình, phiên bản | Nơi lưu mô hình, ngày huấn luyện, chỉ số đánh giá, trạng thái | M5; Speed nạp mô hình |

Hiện trạng: Batch chưa có mã nguồn. Sáu bảng trên là toàn bộ việc Batch phải cấp cho giao diện.

### 7.4 Backend web cấp cho Trình duyệt

| Nội dung | Cam kết |
| --- | --- |
| Đọc nến, chỉ số, cảnh báo, thống kê, cụm coin, thông tin mô hình | Trình duyệt không truy vấn thẳng kho dữ liệu |
| Đẩy nến, chỉ số và cảnh báo mới qua kết nối trực tiếp | Backend đọc một lần rồi phát cho mọi người đang xem cùng cặp. Sau khi mất kết nối, trình duyệt tải bù được phần đã lỡ |
| Đánh giá quy tắc người dùng trên mỗi nến đã đóng | Áp cooldown của từng quy tắc; cảnh báo chỉ tới chủ quy tắc |
| Chạy thử quy tắc trên 30 ngày lịch sử | Dùng `bar_features` và cùng bộ đánh giá với lúc chạy thật |
| Tài khoản; lưu quy tắc và bản vẽ theo tài khoản | Mục 10.2 |

Hiện trạng: Backend web chưa có mã nguồn.

### 7.5 Mọi lớp cấp cho Grafana nội bộ

Mỗi thành phần xuất số liệu vận hành của mình theo bảng ở mục 10.3. Grafana không đọc kho phục vụ.

## 8. Chỉ số

### 8.1 Luật chung

- Mọi chỉ số tính trên **nến 1 phút đã đóng**. "Mức thường" là trung bình của 60 nến liền trước của cùng cặp.
- Khối lượng luôn tính bằng USDT, để so được giữa các cặp.
- Một chỉ số chỉ có một công thức, dùng chung cho Speed, Batch và quy tắc người dùng.
- Chỉ số là tín hiệu, không phải kết luận. Cột "Không được hiểu là" ghi cách đọc sai thường gặp; câu chữ trên
  màn phải tránh các cách đọc đó.

### 8.2 Từ điển chỉ số

| Mã | Định nghĩa | Đơn vị | Không được hiểu là |
| --- | --- | --- | --- |
| `quote_volume` | Tổng giá trị khớp lệnh trong nến | USDT | Dòng tiền vào: mỗi giao dịch luôn có cả bên mua và bên bán |
| `volume_z` | Z-score của log `quote_volume` so với 60 nến liền trước | Độ lệch chuẩn | Xác suất giá biến động |
| `volume_ratio` | `quote_volume` chia cho mức thường | Lần | — |
| `taker_buy_ratio` | Giá trị mua chủ động chia cho `quote_volume` | 0 đến 1 | Tỷ lệ số người mua |
| `trade_count_ratio` | Số lệnh của nến chia cho mức thường | Lần | Số người tham gia |
| `avg_trade_size_ratio` | Quy mô lệnh trung bình (`quote_volume` chia số lệnh) chia cho mức thường | Lần | Bằng chứng có cá voi; đó là việc của `WHALE` |
| `return_pct` | Giá đóng cửa so với giá đóng cửa nến trước | % | — |
| `return_z` | Z-score của `return_pct` so với 60 nến liền trước | Độ lệch chuẩn | — |
| `anomaly_score` | Điểm bất thường của nến do M1 chấm | 0 đến 1 | Xác suất pump & dump |
| `up_prob_15m` | Xác suất do M2 ước lượng rằng giá đóng cửa sau 15 phút cao hơn giá hiện tại | 0 đến 1 | Khuyến nghị mua |
| `volume_forecast` | Khối lượng dự báo của nến do M4a tính trước khi nến mở | USDT | — |
| `volume_vs_forecast` | `quote_volume` chia cho `volume_forecast` | Lần | — |
| `price_forecast_15m` | Giá đóng cửa dự báo sau 15 phút do M4b tính, kèm dải sai số | USDT | Giá mục tiêu |
| `fwd_return_5m`, `fwd_return_15m`, `fwd_return_60m` | Biến động giá 5, 15, 60 phút sau một nến. Chỉ có trên lịch sử | % | Lợi nhuận đạt được: chưa tính phí và trượt giá |

## 9. Mô hình học máy

### 9.1 Danh mục mô hình

Batch huấn luyện, Speed hoặc Batch chấm điểm. Mỗi mô hình phải ra một thứ người dùng nhìn thấy được (D5).

| Mã | Bài toán | Thuật toán | Đầu vào | Người dùng thấy | Chấm điểm ở | Chỉ số đánh giá |
| --- | --- | --- | --- | --- | --- | --- |
| M1 | Phát hiện nến bất thường | Isolation Forest. Nếu thư viện Isolation Forest không chạy được với bản Spark của nhóm thì dùng Random Forest, nhãn là "nến đột biến kéo theo biến động giá lớn trong 15 phút" | Bảng chỉ số nến | `anomaly_score` trên mỗi nến: điểm đánh dấu thứ hai trên biểu đồ bên cạnh quy tắc z-score; dùng được trong quy tắc người dùng | Speed | AUC trên nhãn nêu ở cột Thuật toán |
| M2 | Giá tăng hay giảm sau 15 phút (D9) | GBT Classifier | Bảng chỉ số nến và chỉ báo kỹ thuật | `up_prob_15m` ở W-CHT-01, kèm độ chính xác của mô hình | Speed | AUC, độ chính xác |
| M3 | Phân cụm coin theo mức biến động | K-Means, 3 cụm: ổn định, trung bình, biến động mạnh | Độ lệch chuẩn của `return_pct`, khối lượng trung bình, tần suất đột biến theo ngày | Nhóm của lịch nhiệt ở W-MON-01; chọn cả cụm khi tạo quy tắc | Batch, mỗi ngày | Silhouette |
| M4a | Dự báo khối lượng nến kế tiếp (D8) | Hồi quy | Khối lượng các nến trước, giờ trong ngày | Dải khối lượng dự kiến trên biểu đồ; `volume_vs_forecast` trong quy tắc người dùng | Speed | RMSE, so với cách đoán "bằng nến trước" |
| M4b | Dự báo giá sau 15 phút (D8) | Hồi quy | Giá và bảng chỉ số các nến trước | Đường giá dự báo kèm dải sai số trên biểu đồ | Speed | RMSE, so với cách đoán "giá không đổi" |

M5 không phải mô hình: đó là màn W-MDL-01 trình bày chất lượng của M1 đến M4b.

### 9.2 Luật trình bày kết quả mô hình

- Ở đâu hiện kết quả mô hình thì ở đó hiện chỉ số đánh giá trên tập kiểm tra và ngày huấn luyện.
- Kết quả của M2 và M4b luôn đi kèm dòng "không phải khuyến nghị đầu tư".
- M4a và M4b luôn được so với cách đoán đơn giản ghi ở mục 9.1. Mô hình không hơn cách đoán đơn giản thì màn
  ghi rõ điều đó.
- Chưa có phiên bản đang dùng thì ghi "chưa có mô hình" và không hiện số.

## 10. Yêu cầu phi chức năng và vận hành

### 10.1 Mục tiêu nghiệm thu

| Hạng mục | Mục tiêu | Cách đo |
| --- | --- | --- |
| Độ trễ cảnh báo | Không quá 60 giây từ lúc nến đóng tới lúc cảnh báo hiện trên web | Số liệu "độ trễ đầu ra" ở G-OBS-01 |
| Cảnh báo trùng | Bằng 0 | Đếm mã cảnh báo trùng sau khi xử lý lại một ngày dữ liệu |
| Lượng cảnh báo mặc định | Trung bình không quá 10 cảnh báo mỗi cặp mỗi ngày, tính trên 30 ngày lịch sử | Bảng `spike_events` |
| Tải trang | Không quá 3 giây cho lần mở đầu | Đo trên máy demo |
| Biểu đồ | Một ngày nến 1 phút (1440 nến) kéo và phóng to không giật | Thử trên máy demo |
| Tải đồng thời | 100 người xem cùng lúc với một bản Backend web (D6) | Kiểm thử tải 100 kết nối trực tiếp |
| Lịch sử | Ít nhất 30 ngày nến 1 phút cho mỗi cặp | Bảng `ohlcv_1m` |
| Trình duyệt | Chrome bản hiện hành, khổ 1440 | — |

### 10.2 Tài khoản và dữ liệu cá nhân

- Đăng ký bằng tên đăng nhập và mật khẩu. Không xác minh email, không đăng nhập bằng bên thứ ba (D7).
- Mật khẩu chỉ lưu dạng băm. Hệ thống không lưu và không ghi log mật khẩu gốc.
- Dữ liệu gắn với một người chỉ gồm: tên đăng nhập, quy tắc, cảnh báo theo quy tắc, bản vẽ.
- Mọi yêu cầu đọc hoặc sửa quy tắc, cảnh báo riêng, bản vẽ đều được kiểm tra chủ sở hữu ở Backend web.

### 10.3 Quan sát vận hành

Grafana nội bộ cho nhóm biết pipeline có chạy đúng không (D10). Đây cũng là nơi đo các mục tiêu ở mục 10.1.

| Thành phần | Theo dõi | Dấu hiệu có vấn đề |
| --- | --- | --- |
| Crawl | Số bản ghi mỗi phút theo cặp, số lỗi, số lần bị sàn giới hạn, số lần mất kết nối | Một cặp ngừng có dữ liệu |
| Hàng đợi tin | Số tin mỗi giây theo luồng, độ trễ của bên đọc | Độ trễ tăng liên tục |
| Speed | Thời gian xử lý mỗi lượt so với chu kỳ 5 giây, số dòng vào mỗi giây | Một lượt chạy lâu hơn chu kỳ |
| Batch | Lần chạy gần nhất thành công hay thất bại, thời lượng, số dòng ghi ra, ngày huấn luyện từng mô hình | Job thất bại; mô hình quá 7 ngày chưa huấn luyện lại |
| Kho phục vụ | Bộ nhớ, dung lượng, độ trễ truy vấn | Gần đầy; truy vấn chậm dần |
| Backend web | Số kết nối trực tiếp, số yêu cầu mỗi giây, độ trễ, tỷ lệ lỗi, thời gian đánh giá quy tắc | Gần 100 kết nối; tỷ lệ lỗi tăng |
| Đầu ra | Tuổi của nến mới nhất theo cặp, độ trễ từ lúc nến đóng tới lúc có cảnh báo, số cảnh báo mỗi giờ theo loại | Cảnh báo tăng vọt, hoặc bằng 0 kéo dài |

## 11. Danh mục tính năng

### 11.1 Giám sát và biểu đồ

| Mã | Tính năng | Câu hỏi của người dùng | Màn | Nguồn | Ưu tiên | Đợt |
| --- | --- | --- | --- | --- | --- | --- |
| F1 | Bảng cảnh báo trực tiếp | Cặp nào vừa đột biến? | W-MON-01 | Speed | Must | 1 |
| F2 | Biểu đồ giao dịch tương tác: nến, khối lượng, điểm đánh dấu, chỉ báo kỹ thuật, đổi khung thời gian, công cụ vẽ (đường xu hướng, đường ngang, vùng chữ nhật, Fibonacci) | Đột biến nằm ở đâu so với giá? | W-CHT-01, W-CHT-02 | Speed, Batch | Must | 1; công cụ vẽ ở đợt 3 |
| F3 | Chi tiết một sự kiện | Ai gây ra, theo hướng nào? | W-CHT-03 | Speed | Must | 1 |
| F4 | Tổng quan thị trường: lịch nhiệt cặp × phút, nhóm theo cụm coin | Toàn thị trường đang thế nào? | W-MON-01 | Speed, M3 | Must | 4 |
| F5 | Áp lực mua bán: tỷ lệ mua chủ động dưới biểu đồ nến | Bên nào đang chủ động? | W-CHT-01 | Speed | Should | 1 |
| F6 | Giao dịch cá voi: điểm trên biểu đồ theo thời gian và giá trị lệnh | Có lệnh lớn bất thường không? | W-CHT-01, W-MON-01 | Speed | Should | 4 |
| F7 | Lưu bản vẽ theo tài khoản và theo cặp | Lần sau mở lại còn vùng tôi đã vẽ không? | W-CHT-01 | Backend web | Should | 3 |

### 11.2 Quy tắc của người dùng

| Mã | Tính năng | Màn | Ưu tiên | Đợt |
| --- | --- | --- | --- | --- |
| R1 | Tạo, sửa, bật, tắt, xóa quy tắc; quy tắc mẫu | W-RUL-01, W-RUL-02 | Must | 3 |
| R2 | Bảng cảnh báo của tôi | W-MON-01 | Must | 3 |
| R3 | Chạy thử quy tắc trên 30 ngày lịch sử | W-RUL-01 | Should | 3 |
| R4 | Thông báo ra Telegram hoặc email khi quy tắc khớp | — | Could | 4 |

### 11.3 Mô hình học máy

| Mã | Tính năng | Màn | Ưu tiên | Đợt |
| --- | --- | --- | --- | --- |
| M1 | Điểm bất thường trên mỗi nến | W-CHT-01 | Must | 2 |
| M2 | Xác suất giá tăng sau 15 phút | W-CHT-01 | Must | 2 |
| M3 | Cụm coin theo mức biến động | W-MON-01, W-MDL-01 | Must | 2 |
| M4a | Dải khối lượng dự kiến | W-CHT-01 | Must | 2 |
| M4b | Đường giá dự báo | W-CHT-01 | Must | 2 |
| M5 | Trang đánh giá mô hình | W-MDL-01 | Should | 2 |

### 11.4 Lịch sử và thống kê

| Mã | Tính năng | Câu hỏi của người dùng | Màn | Ưu tiên | Đợt |
| --- | --- | --- | --- | --- | --- |
| H1 | Lịch sử và thống kê đột biến: lịch nhiệt giờ × thứ, số đột biến theo cặp, bảng tra cứu | Bao lâu xảy ra một lần, giờ nào hay xảy ra? | W-HIS-01 | Must | 2 |
| H2 | Diễn biến giá sau đột biến, tách theo hướng và kiểu | Cảnh báo có đáng tin không? | W-HIS-01, W-CHT-03 | Should | 4 |
| H3 | Hồ sơ khối lượng theo giờ: trung vị và phân vị 95 của 24 giờ | Mức thường của giờ này là bao nhiêu? | W-HIS-01 | Could | 4 |

### 11.5 Bốn đợt làm

| Đợt | Mục đích | Gồm | Điều kiện xong |
| --- | --- | --- | --- |
| 1 | Trader thấy cảnh báo trực tiếp | F1, F2 (chưa có công cụ vẽ), F3, F5, chạy trên dữ liệu giả lập của Speed | AT-01, AT-02, AT-03 |
| 2 | Có lịch sử và mô hình | Nạp 30 ngày lịch sử; H1; M1 đến M5 | AT-04, AT-09, AT-13 |
| 3 | Người dùng có quy tắc riêng | Tài khoản; R1, R2, R3; công cụ vẽ của F2; F7 | AT-05, AT-06, AT-07, AT-11, AT-12 |
| 4 | Hoàn thiện | F4, F6, H2, H3, R4 | AT-08, AT-10, AT-14 |

## 12. Kịch bản nghiệm thu

| Mã | Tình huống | Kết quả bắt buộc | Tính năng |
| --- | --- | --- | --- |
| AT-01 | Phát dữ liệu giả lập có một phút đột biến khối lượng | Đúng một cảnh báo `VOLUME_SPIKE` hiện ở W-MON-01 trong 60 giây sau khi nến đóng, có mức độ, hướng, kiểu | F1 |
| AT-02 | Gửi lại toàn bộ giao dịch của phút đó lần thứ hai | Không có cảnh báo mới; số cảnh báo không đổi | F1 |
| AT-03 | Nến đang chạy đã có khối lượng vượt ngưỡng | Chưa có cảnh báo; cảnh báo chỉ xuất hiện sau khi nến đóng | F1, F2 |
| AT-04 | So số đột biến của cùng một ngày ở màn trực tiếp và ở W-HIS-01 | Hai con số bằng nhau | H1 |
| AT-05 | A2 tạo quy tắc từ mẫu "chỉ lệnh mua lớn", bật, rồi có nến khớp | Cảnh báo hiện ở thẻ "Của tôi" của người đó; tài khoản khác không thấy | R1, R2 |
| AT-06 | A2 chạy thử một quy tắc trên 30 ngày | Trả về số lần báo và phân phối biến động giá sau 5, 15, 60 phút | R3 |
| AT-07 | Hai nến liền nhau cùng khớp một quy tắc có cooldown 5 phút | Chỉ một cảnh báo | R1 |
| AT-08 | 100 kết nối trực tiếp mở cùng lúc trong 10 phút | Độ trễ cảnh báo vẫn không quá 60 giây; tỷ lệ lỗi dưới 1% | F1 |
| AT-09 | Chạy khi chưa có phiên bản mô hình nào | Các ô kết quả mô hình ghi "chưa có mô hình", không hiện số; các phần còn lại chạy bình thường | M1, M2, M4a, M4b |
| AT-10 | Ngắt mạng của trình duyệt 2 phút rồi nối lại | Màn báo dữ liệu dừng lúc nào; sau khi nối lại, cảnh báo phát trong 2 phút đó có đủ | F1 |
| AT-11 | A1 mở W-RUL-01 | Chuyển tới W-ACC-01; đăng nhập xong quay lại W-RUL-01 | R1 |
| AT-12 | A2 vẽ một vùng trên biểu đồ BTCUSDT, đăng xuất, đăng nhập lại | Vùng đã vẽ còn nguyên | F7 |
| AT-13 | Mở W-MDL-01 sau một lần huấn luyện | Mỗi mô hình có chỉ số đánh giá và ngày huấn luyện; M4a và M4b có số so sánh với cách đoán đơn giản | M5 |
| AT-14 | Dừng nguồn dữ liệu của một cặp | G-OBS-01 cho thấy cặp đó ngừng có dữ liệu trong 2 phút | D10 |

## 13. Ngoài phạm vi

Không xây và không thiết kế trong phiên bản này. Đưa vào lại cần một quyết định mới ở chương 14.

| Hạng mục | Vì sao ngoài phạm vi |
| --- | --- |
| Độ sâu sổ lệnh theo thời gian | Dữ liệu chỉ là ảnh chụp tại lúc thu thập, không thành chuỗi thời gian |
| Lịch sử giao dịch từng lệnh trước lúc bật thu thập | Sàn chỉ trả 1000 giao dịch gần nhất qua REST. F6 chỉ có dữ liệu từ lúc bật thu thập |
| Tin tức và mạng xã hội | Không có nguồn dữ liệu |
| Gợi ý mua bán, giao dịch tự động | Sản phẩm chỉ cảnh báo và giải thích |
| Sàn khác ngoài Binance Spot | D2 |
| Grafana hoặc Kibana làm giao diện cho người dùng cuối | D3: thiếu chỉ báo kỹ thuật, công cụ vẽ và sức chịu tải nhiều người |
| Bản di động, giao diện sáng | D11: một khổ 1440, nền tối |
| Phân vai trò, quản trị người dùng, xác minh email | D7 |

## 14. Quyết định đã chốt và rủi ro đã chấp nhận

### 14.1 Quyết định

| Mã | Chủ đề | Quyết định |
| --- | --- | --- |
| D1 | Người dùng | Phục vụ cả trader và nhà phân tích, chung một loại tài khoản |
| D2 | Cặp theo dõi | 10–20 cặp USDT có khối lượng lớn nhất trên Binance Spot |
| D3 | Giao diện người dùng cuối | Web tự viết. Không dùng Grafana hay Kibana làm giao diện sản phẩm, vì cần chỉ báo kỹ thuật, công cụ vẽ và tương tác như trên sàn, chịu tải nhiều người |
| D4 | Định nghĩa đột biến | Quy tắc mặc định theo z-score, kèm hướng Mua/Bán và kiểu Đám đông/Lệnh lớn; người dùng tự định nghĩa quy tắc riêng |
| D5 | Spark MLlib | Bốn bài toán: phát hiện bất thường (Isolation Forest, dự phòng Random Forest), phân loại tăng giảm (GBT), phân cụm coin (K-Means), dự báo bằng hồi quy |
| D6 | Tải | Khoảng 100 người xem cùng lúc |
| D7 | Đăng nhập | Tài khoản đơn giản: tên đăng nhập và mật khẩu; quy tắc và bản vẽ lưu trên máy chủ |
| D8 | Dự báo hồi quy | Dự báo cả khối lượng (M4a) và giá (M4b) |
| D9 | Khung dự đoán của M2 | Giá tăng hay giảm sau 15 phút |
| D10 | Grafana | Dùng nội bộ để nhóm giám sát pipeline. Không phải giao diện cho người dùng cuối, không phải phương án dự phòng cho web |
| D11 | Design system | shadcn/ui với token riêng cho giao dịch: nền tối, chữ Inter 13px, số dùng JetBrains Mono, bo góc 8, xanh là tăng và đỏ là giảm |
| D12 | Tên sản phẩm | Spikelens |
| D13 | Lựa chọn công nghệ | Đặc tả nghiệp vụ không chọn kho phục vụ, thư viện biểu đồ hay nguồn số liệu vận hành. Thiết kế kỹ thuật chọn, miễn đáp ứng chương 7 và chương 10 |
| D14 | Con số của phiên bản 1.0 | Các ngưỡng ở mục 5.1, giới hạn ở mục 5.2 và mục tiêu ở mục 10.1 là con số chính thức của phiên bản 1.0. Đổi một con số là đổi cấu hình và ghi vào sổ thay đổi ở chương 15 |

### 14.2 Rủi ro đã chấp nhận

| Rủi ro | Hệ quả chấp nhận | Cách xử lý |
| --- | --- | --- |
| Ngưỡng z-score 3 và 6, ngưỡng hướng 0,6 và 0,4 đặt theo kinh nghiệm, không theo kiểm định trên dữ liệu thật | Lượng cảnh báo có thể lệch mục tiêu 10 cảnh báo mỗi cặp mỗi ngày | Sau khi có 30 ngày lịch sử, đối chiếu bằng H1, H2, R3 rồi chỉnh ngưỡng theo D14 |
| Dự đoán hướng giá ngắn hạn (M2) và giá (M4b) thường chỉ nhỉnh hơn đoán ngẫu nhiên | Mô hình có thể không hữu ích cho giao dịch | Luôn hiện chất lượng thật và so với cách đoán đơn giản (mục 9.2) |
| Spark MLlib không có sẵn Isolation Forest | M1 phải dùng thư viện ngoài | Dự phòng Random Forest đã ghi ở mục 9.1 |
| Phân cụm trên 10–20 cặp có ít điểm dữ liệu | Cụm có thể đổi giữa các ngày | Cố định 3 cụm; W-MDL-01 hiện silhouette |
| Giao dịch từng lệnh không có lịch sử | F6 và chỉ số về cá voi chỉ có từ lúc bật thu thập | Bật thu thập trực tiếp sớm để tích lũy |
| Luồng giao dịch trực tiếp của Crawl có sau Speed | Đợt 1 demo bằng dữ liệu giả lập | Đã ghi ở mục 7.1 và 11.5 |
| Web tự viết tốn công hơn dùng công cụ có sẵn | Đợt 1 chậm hơn | Dùng thư viện biểu đồ đã có chỉ báo và công cụ vẽ; không tự vẽ biểu đồ |
| Quy tắc người dùng quá lỏng sẽ báo liên tục | Tốn tài nguyên, làm phiền người dùng | Cooldown bắt buộc và tối đa 10 quy tắc đang bật (mục 5.2) |

## 15. Phụ lục: sổ thay đổi

| Phiên bản | Ngày | Thay đổi |
| --- | --- | --- |
| 1.0 | 2026-12-24 | Bản đặc tả đầu tiên, thay bản phân tích sản phẩm. Thêm danh mục màn có mã, actor và quyền, đối tượng dữ liệu, luật bất biến, luồng liên thông, hợp đồng giữa các lớp, từ điển chỉ số, kịch bản nghiệm thu. Thêm D12, D13, D14 |
