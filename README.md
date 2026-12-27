# Spikelens · BigData_Master

Spikelens theo dõi giao dịch Binance Spot và phân tích đột biến khối lượng trên hai tháng dữ liệu lịch sử. Bản MVP chạy bằng Docker Compose, mặc định theo dõi 10 cặp USDT.

[Chạy lần đầu](#chạy-lần-đầu) · [Mở lại khi đã có dữ liệu](#mở-lại-khi-đã-có-dữ-liệu) · [Giao diện MVP](#giao-diện-mvp) · [Kiểm tra và xử lý lỗi](#kiểm-tra-và-xử-lý-lỗi)

![Spikelens theo dõi giá BTC/USDT, giao dịch mới, danh sách 10 cặp và đột biến lịch sử](docs/images/serving-mvp/market.png)

## Pipeline hoạt động thế nào?

```mermaid
flowchart LR
    REST[Binance REST] --> C[crawler] --> K1[Kafka crypto_klines_1m]
    K1 --> S[sink] --> RAW[(HDFS JSONL)]
    RAW --> B[Spark Batch] --> P[(HDFS Parquet)]
    P --> M[(MongoDB crypto)]
    B --> ML[MLlib] --> V[(HDFS và volume models)]
    ML --> M
    WS[Binance WebSocket] --> T[trades] --> K2[Kafka crypto_trades]
    K2 --> API[FastAPI serving]
    M --> API
    API --> UI[Spikelens trên trình duyệt]
```

| Luồng | Dữ liệu | Thời điểm cập nhật |
|---|---|---|
| Trực tiếp | `trades` gửi từng giao dịch qua Kafka. Serving tổng hợp nến 1 phút và giữ tối đa 60 mốc phút trong RAM. | Trình duyệt lấy dữ liệu mỗi 2 giây khi tab đang hiển thị. |
| Lịch sử | `crawler` nạp nến đã đóng, `sink` ghi file ngày lên HDFS. Spark tính các bảng, lưu Parquet, công bố sang MongoDB và huấn luyện mô hình. | Trình duyệt đọc lại mỗi 30 giây. Kết quả chỉ thay đổi khi Batch ghi dữ liệu mới. |

**Phạm vi MVP.** [Compose](compose.yaml) khởi động đủ hai luồng trên. Serving đọc trực tiếp `crypto_trades`. [Spark Speed Layer](speed_layer/README.md) chưa nằm trong Compose này. MVP không cần Redis và chưa phát cảnh báo suy luận của Speed. Spark Batch chạy ở chế độ `local[2]` với một DataNode HDFS.

## Chạy lần đầu

### 1. Chuẩn bị môi trường

Cần Git, Bash, Docker Engine chạy Linux containers, Docker Compose v2 và mạng để tải image, truy cập Binance REST cùng WebSocket. Python, Java, Spark và Node.js được đóng gói trong image. Nếu chưa có mã nguồn, clone repo theo bước 2 trước khi kiểm tra thư mục. Các lệnh vận hành chạy từ thư mục gốc chứa `compose.yaml` và `run-lambda.sh`.

**Windows với WSL 2.** Trên máy demo, Docker nằm trong bản phân phối `BigDataDocker` ở ổ D. Mở PowerShell tại thư mục gốc rồi vào WSL. Máy khác thay tên bản phân phối cho phù hợp.

```powershell
wsl -l -v
wsl -d BigDataDocker -u root
```

**Linux hoặc terminal WSL.** Kiểm tra Docker và thư mục hiện hành. Nếu không thấy `run-lambda.sh`, chuyển tới thư mục repo trước khi tiếp tục.

```bash
pwd
ls compose.yaml run-lambda.sh serving_layer/Dockerfile
docker version
docker compose version
```

### 2. Chuẩn bị mã nguồn MVP và Crawler

Nếu đã có thư mục làm việc trên nhánh `feat/serving-layer-mvp`, bỏ qua lệnh clone.
Với máy mới, sau khi nhánh được đẩy lên GitHub, chạy hai lệnh sau từ thư mục cha muốn chứa dự án.

```bash
git clone --branch feat/serving-layer-mvp https://github.com/anhnqak57/BigData_Master.git
cd BigData_Master
```

Bản MVP cần thêm Dockerfile và bộ gửi Kafka trong [feat/binance-crawler](https://github.com/anhnqak57/BigData_Master/tree/feat/binance-crawler). Kiểm tra hai vị trí mà script tự nhận.

```bash
git branch --show-current
if [ ! -f ./crawler/Dockerfile ] && [ ! -f ../BigData_Crawler/crawler/Dockerfile ]; then
  git fetch origin
  git worktree add --detach ../BigData_Crawler origin/feat/binance-crawler
fi
```

Nếu đã có Crawler ở vị trí khác, bỏ qua bước tạo worktree và đặt `CRAWLER_DIR` trỏ tới **thư mục chứa Dockerfile**, chẳng hạn `export CRAWLER_DIR=../BigData_Crawler/crawler`. Dùng worktree cùng môi trường Git đã tạo repo. Nếu repo được clone bằng Git Windows và WSL không đọc được liên kết worktree, tạo worktree bằng Git trong PowerShell rồi chạy script bằng WSL.

### 3. Khởi động toàn bộ MVP

```bash
bash run-lambda.sh
```

[Script](run-lambda.sh) kiểm tra Compose, build ba image Crawler, Batch và Serving rồi khởi động các dịch vụ phụ thuộc. Crawler đọc lịch sử và tiến trình `trades` thu giao dịch trực tiếp song song. Spark chỉ bắt đầu khi Crawler lịch sử và Sink đã thành công, MongoDB sẵn sàng.

Có thể mở [dashboard](http://127.0.0.1:8080) ngay khi `serving` đã chạy. Lần đầu các bảng lịch sử có thể còn trống. Script đợi Batch kết thúc và trả mã thoát của container Batch nếu đã tới bước này. Để xem tiến độ, mở terminal Bash thứ hai tại thư mục gốc.

```bash
docker compose ps -a
docker compose logs --tail 20 -f crawler sink batch
```

Nhấn `Ctrl+C` để dừng xem log. Trên WSL, giữ một terminal hoạt động để duy trì luồng trực tiếp, ví dụ `docker compose logs -f trades serving`.

### 4. Xác nhận hệ thống đã sẵn sàng

| Dịch vụ | Trạng thái mong đợi sau khi hoàn tất | Vai trò |
|---|---|---|
| `kafka`, `mongo`, `namenode`, `serving` | `Up (healthy)` | Broker, kho phục vụ, quản lý HDFS, API và giao diện |
| `datanode`, `trades` | `Up` | Lưu block HDFS và nhận giao dịch liên tục |
| `crawler`, `sink`, `batch` | `Exited (0)` | Các tác vụ theo đợt đã hoàn thành thành công |

Mở [Thị trường](http://127.0.0.1:8080/#market) và quan sát giờ khớp lệnh mới. Trong [Batch jobs](http://127.0.0.1:8080/#batch), kiểm tra thời điểm, trạng thái và số dòng của lượt gần nhất. [Swagger UI](http://127.0.0.1:8080/docs) cho phép thử các API đọc dữ liệu.

## Mở lại khi đã có dữ liệu

Nếu đã có image Crawler và volume MongoDB, lệnh sau mở dashboard và tiếp tục nhận giao dịch. Compose khởi động Kafka và MongoDB nếu cần. Không chạy lại Spark.

```bash
docker compose up -d --build trades serving
docker compose ps
```

Nếu chỉ sửa giao diện hay API và `trades` vẫn đang chạy, dùng `docker compose up -d --build serving`.

### Cập nhật lịch sử

Chạy lại `bash run-lambda.sh` sau khi ngày UTC kết thúc. Crawler bỏ qua file ngày đã hoàn chỉnh, Batch tính lại toàn bộ cửa sổ hai tháng. Chưa có lịch tự động. Tránh chạy hai lượt ghi cùng lúc.

| Biến | Mặc định | Tác dụng |
|---|---|---|
| `END_DATE` | Ngày UTC hiện tại | Ngày kết thúc **không bao gồm**. Ví dụ `2026-12-27` lấy từ 27/10 đến hết 26/12/2026. |
| `SYMBOLS` | BTC, ETH, BNB, SOL, XRP, ADA, DOGE, LINK, LTC, AVAX ghép USDT | Danh sách đầy đủ dạng `BTCUSDT,ETHUSDT,...` dùng chung cho Crawler, Batch và Serving. |
| `TRAIN` | `1` | Đặt `0` để bỏ qua M1, M2, M4a và M4b. M3 vẫn phân cụm lại. |
| `CRAWLER_DIR` | `./crawler` hoặc `../BigData_Crawler/crawler` | Thư mục build image Crawler khi dùng script. |
| `SERVING_PORT` | `8080` | Cổng dashboard trên `127.0.0.1`. Đổi cổng trong các URL tương ứng. |

Ví dụ chạy lại với dữ liệu mới nhất mà không huấn luyện lại bốn mô hình dự báo và phân loại.

```bash
TRAIN=0 bash run-lambda.sh
```

Nếu chỉ cần tính lại chỉ báo, FP-Growth và tương quan từ Parquet đã có, bật HDFS và MongoDB, chờ NameNode báo healthy và dùng đúng `END_DATE` của snapshot. Lệnh này thay thế các bảng phân tích hiện hành trong MongoDB.

```bash
docker compose up -d --wait namenode datanode mongo
docker compose run --rm --no-deps -e END_DATE=2026-12-27 batch --job analytics
```

## Giao diện MVP

Các ảnh chụp từ hệ thống đang chạy với 10 cặp USDT. Giá và số giao dịch trực tiếp thay đổi theo thời điểm xem. Phần lịch sử minh họa dùng 61 ngày UTC, tương ứng 878.400 nến một phút.

### Thị trường và nến lịch sử

Ở [màn hình thị trường](http://127.0.0.1:8080/#market), chọn mã ở cột bên phải. Chế độ **Trực tiếp** trong ảnh đầu trang hiển thị giá và giao dịch vừa nhận. Chọn **Lịch sử** để chuyển giữa 1m, 5m, 15m và 1h, bật chỉ báo hoặc lùi từng trang 160 nến. Ảnh dưới là ETH/USDT khung 1 giờ với EMA 12 và 26. Bảng giao dịch mới vẫn cập nhật từ Kafka khi xem lịch sử.

![Nến ETH/USDT khung 1 giờ với hai đường EMA và khối lượng giao dịch](docs/images/serving-mvp/history.png)

### Phân tích thị trường

Trong [Phân tích](http://127.0.0.1:8080/#insights), chọn kỳ 7 ngày, 30 ngày hoặc toàn kỳ rồi bấm vào một ô để xem hệ số Pearson và số mẫu. Chọn coin để lọc biểu đồ khối lượng theo giờ và luật FP-Growth. Luật mô tả các đột biến cùng xuất hiện trong 5 phút, không xác định coin nào dẫn dắt.

![Ma trận tương quan lợi suất, cụm K-Means, khối lượng theo giờ và luật FP-Growth](docs/images/serving-mvp/insights.png)

### Batch jobs và lưu lượng Crawler

Ở [Batch jobs](http://127.0.0.1:8080/#batch), chọn lượt chạy để đối chiếu số dòng và thời lượng. Biểu đồ Crawler đếm giao dịch trong 30 phút gần nhất. Bảng mô hình hiển thị chỉ số đánh giá của phiên bản mới nhất. Hai lượt trong ảnh là lần chạy Batch gốc và lần chạy riêng nhóm phân tích. Một lần chạy đầy đủ hiện dùng `--job all`.

![Kết quả Batch, lưu lượng giao dịch Kafka và chỉ số của năm mô hình](docs/images/serving-mvp/batch-jobs.png)

## Kiểm tra và xử lý lỗi

Chạy từ Bash tại gốc repo. Bộ kiểm thử HTTP cần dữ liệu demo và giao dịch BTC đang đến.

```bash
docker compose ps -a
docker compose exec -T serving python -m unittest -v test_live test_http
docker compose exec -T namenode hdfs dfs -count /lambda/raw
docker compose exec -T mongo mongosh --quiet crypto --eval 'printjson(db.batch_runs.find().sort({started_at:-1}).limit(1).toArray())'
```

| Triệu chứng | Cách kiểm tra |
|---|---|
| Không tìm thấy Dockerfile Crawler | Kiểm tra `git worktree list` và `CRAWLER_DIR`. Thư mục cần có cả `Dockerfile`, `pipeline.py` và `history.py`. |
| Không mở được trang | Xem `docker compose logs --tail 40 serving`. Nếu cổng bị chiếm, chạy `SERVING_PORT=8081 docker compose up -d serving` rồi mở http://127.0.0.1:8081. |
| Giá ngừng cập nhật | Xem `docker compose logs --tail 40 trades kafka serving` và [bản tin BTC](http://127.0.0.1:8080/api/v1/live?symbol=BTCUSDT). Kiểm tra mạng tới Binance WebSocket. Khi vừa bật lại, Serving cần thời gian đọc bù Kafka. |
| Có giá trực tiếp nhưng chưa có lịch sử | Kiểm tra `docker compose logs --tail 40 crawler sink batch`. Nếu một tác vụ thoát với mã khác 0, xử lý lỗi rồi chạy lại script. |
| Muốn theo dõi Spark đang chạy | Dùng `docker compose logs -f batch`. Bảng `batch_runs` ghi kết quả khi job kết thúc, không hiển thị tiến độ từng stage. |

### Dừng mà vẫn giữ dữ liệu

```bash
docker compose stop
```

Volume `name` và `blocks` lưu HDFS, `serving` lưu MongoDB, `models` lưu mô hình. **Tránh `docker compose down -v` nếu cần giữ dữ liệu.** Kafka lưu tạm trong container. Việc tạo lại broker có thể làm mất bản tin cũ. API MVP chưa có xác thực, chỉ dùng cục bộ.

## Tài liệu liên quan

- [Crawler và cấu trúc file lịch sử](https://github.com/anhnqak57/BigData_Master/blob/feat/binance-crawler/crawler/README.md)
- [Batch Layer, các job và schema MongoDB](batch_layer/README.md)
- [Serving Layer, dashboard và API](serving_layer/README.md)
- [Đặc tả sản phẩm Spikelens](docs/product/dac-ta-nghiep-vu-v1.0.md)
- [Quy tắc phát triển trước khi đóng góp](rules/README.md)
