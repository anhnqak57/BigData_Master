# Batch Layer — xử lý lịch sử Binance và cấp dữ liệu cho Serving

Batch đọc hai tháng nến Binance Spot từ HDFS, tính các bảng lịch sử bằng Spark và công bố
kết quả vào **MongoDB, database `crypto`**. Backend đọc MongoDB để phục vụ biểu đồ,
thống kê và tra cứu mô hình. Speed nạp mô hình từ volume dùng chung.

**Trạng thái tích hợp:** Batch là ứng dụng `spark-submit` chạy theo đợt. Repo hiện chưa có
HTTP server cho các route bên dưới. [API HTTP đề xuất](#api-http-đề-xuất) là hợp đồng
để đội Serving triển khai. [Truy vấn MongoDB](#truy-vấn-mongodb) dùng được ngay khi đã có dữ liệu.

[Danh sách job](#danh-sách-job) · [Dữ liệu cho Serving](#dữ-liệu-cho-serving) · [Cách chạy](#cách-chạy) · [Kiểm thử](#kiểm-thử)

```mermaid
flowchart LR
    REST[Binance REST] --> C[Crawler] --> K[Kafka crypto_klines_1m]
    K --> S[Sink] --> R[(HDFS JSONL)] --> B[Spark Batch]
    B --> P[(HDFS Parquet)] --> M[(MongoDB crypto)]
    B --> V[Volume models] --> SP[Speed]
    B --> MR[model_registry] --> M
    WS[Binance WebSocket] --> T[Trades] --> KT[Kafka crypto_trades] --> SP
    M -.-> API[Backend Serving dự kiến] -.-> UI[Trình duyệt]
```

[Compose](../compose.yaml) chạy Crawler, Kafka, HDFS, MongoDB và Batch. [Speed](../speed_layer/README.md)
đã có mã nguồn riêng, chưa nằm trong Compose này. Batch không cần Redis.
Tham chiếu [đặc tả nghiệp vụ v1.0](../docs/product/dac-ta-nghiep-vu-v1.0.md), đặc biệt mục 5.1, 6.2, 7.3–7.4, 8 và 9.

## Danh sách job

[Job chính](job.py) nhận `--job all` theo mặc định. Một lần chạy thực hiện các bước
dưới đây theo thứ tự. Các bước 1–8 dùng chung SparkSession. Chỉ các lựa chọn trong bảng
lệnh sau mới là tên job gọi được từ CLI.

| Bước | Công việc | Đầu vào và cách xử lý | Đầu ra |
|---|---|---|---|
| 1 | [Kiểm tra lịch sử](storage.py) | Đọc file ngày. Kiểm tra cặp, phút duy nhất, ranh giới thời gian, giá và khối lượng | `ohlcv_1m` |
| 2 | [Tổng hợp nến](storage.py) | Từ 1m, gom theo mốc UTC. Lấy open đầu, close cuối, high lớn nhất, low nhỏ nhất, cộng khối lượng và số lệnh | `ohlcv_5m`, `ohlcv_15m`, `ohlcv_1h` |
| 3 | [Tính đặc trưng](features.py) | So từng nến 1m với tối đa 60 nến trước cùng cặp, cần ít nhất 20 nến cho chỉ số so sánh | `bar_features` |
| 4 | [Phát hiện đột biến](features.py) | Chọn `volume_z >= 3`, cách nhau ít nhất 5 phút mỗi cặp. Tính lợi suất sau 5, 15, 60 phút | `spike_events` |
| 5 | [Thống kê theo giờ](features.py) | Trung vị và phân vị 95 của khối lượng USDT từng giờ UTC trong 30 ngày cuối | `volume_baseline` |
| 6 | [Phân cụm M3](models.py) | K-Means trên độ biến động, khối lượng trung bình và số đột biến mỗi ngày | `coin_clusters`, mô hình M3 |
| 7 | [Huấn luyện](models.py) | M1 phát hiện bất thường, M2 phân loại hướng giá 15 phút, M4a dự báo khối lượng, M4b dự báo giá 15 phút | Bốn PipelineModel khi `TRAIN=1` |
| 8 | [Đăng ký mô hình](models.py) | Thực hiện sau mỗi lần huấn luyện thành công ở bước 6–7. Kiểm tra nạp lại và lưu metrics | `model_registry`, HDFS và volume `models` |
| 9 | [FP-Growth](market.py) | Gom các coin cùng đột biến trong cửa sổ 5 phút, khai phá tập phổ biến và luật kết hợp | `frequent_itemsets`, `association_rules` |
| 10 | [Tương quan coin](market.py) | Ghép lợi suất 5 phút theo thời điểm, tính Pearson từng cặp trên 7 ngày, 30 ngày và toàn kỳ | `coin_correlations` |
| 11 | [Chỉ báo kỹ thuật](indicators.py) | MA, EMA, BOLL, RSI, MACD và VOL trên bốn khung nến | `technical_indicators` |

| `--job` | Đầu vào HDFS cần có | Phạm vi |
|---|---|---|
| `all` | File nến gốc đủ hai tháng | Toàn bộ quy trình, gồm cả ba job phân tích |
| `analytics` | Bốn bảng nến và `spike_events` cùng ngày snapshot | Bước 9–11 |
| `fp-growth` | `spike_events` | Bước 9 |
| `correlation` | `ohlcv_5m` | Bước 10 |
| `indicators` | Cả bốn bảng nến | Bước 11 |

[Điều phối phân tích](analytics_jobs.py) đọc Parquet đã công bố. Khi chạy riêng, `END_DATE`
phải trùng ngày snapshot. Các lệnh này không gọi Binance hay huấn luyện lại mô hình.

## Dữ liệu cho Serving

Trong mạng Docker, kết nối `mongodb://mongo:27017` và chọn database `crypto`.
MongoDB không công bố cổng ra máy chủ. Trình duyệt chỉ gọi Backend. Dùng tài khoản chỉ đọc
khi triển khai môi trường có xác thực. Các khóa dưới đây theo thứ tự trường trong unique index,
trừ `batch_runs` chỉ có index mặc định.

| Collection | Khóa | Trường Backend cần đọc |
|---|---|---|
| `ohlcv_1m`, `ohlcv_5m`, `ohlcv_15m`, `ohlcv_1h` | `symbol, open_time_ms` | `close_time_ms, open, high, low, close, base_volume, quote_volume, trade_count, taker_buy_base_volume, taker_buy_quote_volume` |
| `bar_features` | `symbol, open_time_ms` | Nến 1m, `history_bars, hour_of_day, return_pct, return_z, volume_z, volume_ratio, taker_buy_ratio, trade_count_ratio, avg_trade_size, avg_trade_size_ratio, log_quote_volume` và 5 độ trễ của khối lượng USDT, lợi suất |
| `spike_events` | `symbol, open_time_ms` | Đặc trưng nến, `type, direction, kind, severity, fwd_return_5m, fwd_return_15m, fwd_return_60m` |
| `volume_baseline` | `symbol, hour_of_day` | `median, p95` theo USDT, giờ 0–23 |
| `coin_clusters` | `symbol, date` | `cluster, volatility, mean_volume, spikes_per_day`. Ngày là mốc cuối loại trừ |
| `technical_indicators` | `symbol, interval, open_time_ms` | `close, base_volume, quote_volume` và [các cột chỉ báo](#chỉ-báo-w-cht-02) |
| `frequent_itemsets` | `itemset_id` | `items, freq, windows, support` |
| `association_rules` | `rule_id` | `antecedent, consequent, freq, windows, support, confidence, lift` |
| `coin_correlations` | `period, symbol_a, symbol_b` | `interval, samples, first_ms, last_ms, pearson` |
| `model_registry` | `name, version` | `trained_at, data_end, status, metrics`. Đường dẫn `model_path, hdfs_path` chỉ dùng nội bộ |
| `batch_runs` | `_id` | `job, started_at, end_exclusive, duration_s, status, counts`. Bản ghi cũ có thể thiếu `job` |

### Thời gian, đơn vị và tính nhất quán

- `open_time_ms` là thời điểm mở nến, số nguyên mili giây UTC. `close_time_ms` là mili giây cuối cùng
  của nến. Giá tính bằng USDT trên một đơn vị coin. `base_volume` tính bằng coin, `quote_volume` tính bằng USDT.
- `return_pct` và `fwd_return_*m` là phần trăm, ví dụ `1.5` nghĩa là tăng 1,5%.
  `support, confidence, taker_buy_ratio` nằm trong [0, 1]. Giữ nguyên `null` khi chưa đủ dữ liệu.
  Không đưa lợi suất tương lai vào đầu vào dự đoán hoặc điều kiện chạy thử quy tắc.
- MongoDB giữ bảng hiện hành. [Hàm publish](storage.py) ghi vào `_batch_<tên>`, kiểm tra số dòng và
  khóa rồi đổi tên từng collection. Backend không đọc bảng tạm. Việc đổi tên **không đồng thời trên toàn bộ bảng**.
  Nếu job lỗi giữa chừng, kiểm tra `batch_runs` và chạy lại đúng kỳ trước khi ghép các bảng.
- `batch_runs` ghi khi kết thúc, `status` là `success` hoặc `failed`. Khi tra độ mới, lọc theo
  tên bảng có trong `counts` và kiểm tra lần lỗi gần nhất. Một lượt `analytics` thành công
  không chứng minh nến gốc vừa được cập nhật. Dữ liệu lịch sử theo ngày khác lấy từ HDFS.
- Khi ghép nến 1m trực tiếp và lịch sử, quy đổi `window_start_ms` của Speed thành `open_time_ms`,
  khử trùng theo cặp và phút. Dùng Batch cho ngày đã chốt, Speed cho phần mới hơn.
  Dữ liệu mô hình và tín hiệu trực tiếp thuộc Speed, không nằm trong `bar_features`.

## API HTTP đề xuất

Các đường dẫn sau dành cho Backend xây dựng theo mục 7.4. **Chưa có dịch vụ HTTP để gọi thử.**
Mọi route dùng `GET` với tiền tố `/api/v1`. Đầu ra lấy từ các collection ở trên và bỏ `_id`,
đường dẫn mô hình cùng thông tin kết nối. API vận hành chỉ dành cho quản trị viên.

### Quy ước yêu cầu và phản hồi

- Tham số có dấu `?` là tùy chọn. `symbol` viết hoa như `BTCUSDT`. Chỉ chấp nhận
  `interval` thuộc `1m, 5m, 15m, 1h`. Ánh xạ qua danh sách cố định sang collection tương ứng.
- Nhóm chuỗi thời gian nhận `symbol, from_ms, to_ms` bắt buộc. Lọc `from_ms <= open_time_ms < to_ms`,
  sắp tăng dần, nhận `limit` mặc định 500, tối đa 1000. Đọc thêm một dòng để biết còn trang sau hay không.
  Trang tiếp dùng `from_ms=next_from_ms` bằng mốc mở của dòng đầu chưa trả. Giữ nguyên các bộ lọc còn lại.
- Chuỗi thời gian trả `{"data": [...], "next_from_ms": null}` khi hết trang. Danh sách khác trả
  `{"data": [...]}`, đối tượng đơn trả `{"data": {...}}`. Ngày giờ BSON chuyển sang ISO 8601 UTC.
- Trả `200` với mảng rỗng nếu không có kết quả, `400` khi tham số sai, `404` nếu không tìm thấy
  đối tượng đơn và `503` nếu kho dữ liệu chưa sẵn sàng. Ví dụ lỗi
  `{"error":{"code":"INVALID_RANGE","message":"from_ms phải nhỏ hơn to_ms"}}`.

### Biểu đồ và lịch sử

Bốn route đầu dùng chung bộ tham số chuỗi thời gian.

| Route | Tham số bổ sung | Nguồn và kết quả |
|---|---|---|
| `/candles` | `interval` | Nến từ `ohlcv_<interval>`. Backend bổ sung `interval` từ yêu cầu |
| `/indicators` | `interval` | `technical_indicators`, ghép với nến bằng symbol, interval và open_time_ms |
| `/bar-features` | Không | `bar_features` theo phút, dùng cho phân tích và chạy thử quy tắc |
| `/spikes` | `severity?, direction?, kind?` | `spike_events` gồm lợi suất tương lai. Chỉ có sự kiện `VOLUME_SPIKE` |
| `/spikes/{symbol}/{open_time_ms}` | Không | Một sự kiện cùng đặc trưng nến và biến động giá sau sự kiện |
| `/volume-baseline` | `symbol` | Tối đa 24 dòng `volume_baseline`, tăng dần theo giờ UTC |

Bộ lọc đột biến nhận `severity=medium|high`, `direction=buy|sell|mixed`,
`kind=large_orders|crowd`. Mức cao bắt đầu tại `volume_z >= 6`.
Không áp dụng cooldown lần hai trên `spike_events`.

### Phân tích thị trường và vận hành

| Route | Tham số | Cách đọc |
|---|---|---|
| `/clusters` | `symbol?, cluster?` | `coin_clusters`, nhóm `stable`, `medium`, `volatile` |
| `/correlations` | `period, symbol?, other?` | `coin_correlations`. Kỳ `7d`, `30d` hoặc `full`. Một symbol có thể ở cả hai phía. Nếu có other, yêu cầu symbol và sắp hai mã tăng dần trước khi tra |
| `/itemsets` | `symbol?, min_support?, limit?` | `frequent_itemsets`, lọc symbol thuộc items, xếp support giảm dần |
| `/association-rules` | `antecedent?, consequent?, min_confidence?, min_lift?, limit?` | `association_rules`, mỗi bộ lọc mã kiểm tra phần tử trong mảng tương ứng. Xếp lift giảm dần |
| `/models` | `name?` | `model_registry`, trả phiên bản mới nhất mỗi tên theo version, gồm ngày huấn luyện và metrics |
| `/models/{name}/{version}` | Không | Chi tiết một phiên bản, gồm ngưỡng và kết quả đánh giá đã lưu |
| `/admin/batch-runs` | `job?, status?, limit?` | `batch_runs`, sắp started_at giảm dần. Dùng counts để biết các bảng đã ghi |

Các route có `limit?` ở bảng này mặc định trả 50 dòng, tối đa 500. Dùng khóa duy nhất
làm tiêu chí phụ khi đồng hạng. Bộ lọc FP-Growth chỉ lọc các kết quả đã khai phá.
Muốn lấy cả luật dưới ngưỡng lúc huấn luyện, chạy lại `--job fp-growth` với ngưỡng thấp hơn.

### Ví dụ hợp đồng

Ví dụ nến từ snapshot có `END_DATE=2026-12-27`. Dữ liệu lấy từ MongoDB, định dạng HTTP minh họa.

```http
GET /api/v1/candles?symbol=BTCUSDT&interval=1m&from_ms=1793059200000&to_ms=1793059260000
```

```json
{
  "data": [{
    "symbol": "BTCUSDT", "interval": "1m",
    "open_time_ms": 1793059200000, "close_time_ms": 1793059259999,
    "open": 80150.56, "high": 80152.0, "low": 80133.96, "close": 80145.98,
    "base_volume": 6.14216, "quote_volume": 492256.5468495, "trade_count": 936,
    "taker_buy_base_volume": 1.71089, "taker_buy_quote_volume": 137118.8010714
  }],
  "next_from_ms": null
}
```

Ví dụ tra tương quan với thứ tự mã đảo so với khóa trong MongoDB.

```http
GET /api/v1/correlations?symbol=ETHUSDT&other=BTCUSDT&period=7d
```

```json
{
  "data": [{
    "symbol_a": "BTCUSDT", "symbol_b": "ETHUSDT", "period": "7d", "interval": "5m",
    "samples": 2016, "first_ms": 1795737600000, "last_ms": 1798329300000,
    "pearson": 0.9001290876395371
  }]
}
```

## Truy vấn MongoDB

Từ thư mục gốc dự án, mở shell MongoDB trong mạng Compose.

```sh
docker compose exec mongo mongosh --quiet crypto
```

Chạy các truy vấn sau trong `mongosh`. Đổi khoảng thời gian nếu dùng snapshot khác.

```javascript
const range = {symbol: "BTCUSDT", open_time_ms: {$gte: 1793059200000, $lt: 1793059260000}}
db.ohlcv_1m.find(range, {_id: 0}).sort({open_time_ms: 1}).limit(501)
db.technical_indicators.find({...range, interval: "1m"}, {_id: 0}).sort({open_time_ms: 1})
db.spike_events.find({symbol: "BTCUSDT", severity: "high"}, {_id: 0, open_time_ms: 1, volume_z: 1, fwd_return_15m: 1}).sort({open_time_ms: -1}).limit(5)
db.coin_correlations.findOne({period: "7d", symbol_a: "BTCUSDT", symbol_b: "ETHUSDT"}, {_id: 0})
db.association_rules.findOne({rule_id: "BTCUSDT->ETHUSDT"}, {_id: 0})
db.model_registry.find({name: "m2_up_15m"}, {_id: 0, model_path: 0, hdfs_path: 0}).sort({version: -1}).limit(1)
db.batch_runs.find({status: "success", "counts.technical_indicators": {$exists: true}}, {_id: 0}).sort({started_at: -1}).limit(1)
```

## Cách chạy

Từ PowerShell tại thư mục gốc của worktree Batch, dùng môi trường WSL đã cài trên ổ D.

```powershell
wsl -d BigDataDocker -u root -- bash run-lambda.sh
wsl -d BigDataDocker -u root -- docker compose ps -a
wsl -d BigDataDocker -u root -- docker compose logs -f batch
```

Trong Linux có Docker Engine và Compose v2, chạy [run-lambda.sh](../run-lambda.sh) từ thư mục gốc.
Nếu `./crawler/Dockerfile` chưa có trên nhánh đang dùng, script tìm `../BigData_Crawler/crawler`.
Có thể đặt `CRAWLER_DIR` trỏ đến thư mục `crawler` của nhánh `feat/binance-crawler`.
Ví dụ sau dành cho bản clone chưa có worktree Crawler.

```sh
git fetch origin
git worktree add --detach ../BigData_Crawler origin/feat/binance-crawler
bash run-lambda.sh
```

Không chạy hai đợt Batch đồng thời. Giữ WSL chạy để duy trì dịch vụ trực tiếp.

Ngày UTC kết thúc bị loại trừ. Mặc định là hôm nay, lùi hai tháng theo lịch.
Có thể cấu hình danh sách 10–20 cặp qua SYMBOLS, phân cách bằng dấu phẩy.
Cấu hình mẫu chọn cố định 10 cặp. Không tự xếp hạng theo thanh khoản.
Mỗi lần chạy sẽ bù ngày thiếu rồi tính lại cửa sổ. TRAIN=0 bỏ qua M1, M2, M4a, M4b.
M3 vẫn phân cụm lại. Ví dụ chạy thủ công hoặc gọi hằng ngày từ cron sau 00:00 UTC.

```sh
END_DATE=2026-12-27 TRAIN=0 bash run-lambda.sh
docker compose exec -T namenode hdfs dfs -count /lambda/raw
docker compose exec -T namenode hdfs fsck /lambda
docker compose exec -T kafka /opt/kafka/bin/kafka-get-offsets.sh --bootstrap-server kafka:9092
docker compose exec -T mongo mongosh --quiet crypto --eval 'printjson(db.batch_runs.find().sort({started_at:-1}).limit(1).toArray())'
docker compose exec -T mongo mongosh --quiet crypto --eval 'printjson(db.model_registry.find().toArray())'
docker compose stop
```

Không có lịch tự chạy trên máy. Để chạy lại sau khi dừng dùng script trên.
Dữ liệu nằm trong các volume name, blocks, serving và models. Không dùng down -v nếu cần giữ dữ liệu.
HDFS một DataNode, một bản sao, Kafka một broker và Spark local[2] dành cho demo.
Kafka lưu tạm trong container. Khi thay container, dữ liệu topic có thể mất, nến lịch sử
đã công bố vẫn còn trên HDFS. Chưa có HA, xác thực dịch vụ hoặc chính sách dọn snapshot cũ.

## Dữ liệu và kết quả

- File nguồn theo ngày nằm ở `/lambda/raw/binance/spot/klines_1m/v1/<tập cặp>/dt=YYYY-MM-DD/klines_1m_YYYY-MM-DD.jsonl.gz`.
  Mỗi dòng là một nến. Xem [README của Crawler](https://github.com/anhnqak57/BigData_Master/blob/feat/binance-crawler/crawler/README.md) để biết các trường, khóa Kafka và quy tắc phục hồi.
- Spark đọc đúng các đường dẫn của hai tháng, kiểm tra đủ phút và khóa duy nhất, sau đó ghi
  `/lambda/curated/<bảng>/as_of=YYYY-MM-DD/part-*.snappy.parquet`. Ngày as_of là mốc cuối loại trừ.
  Mỗi thư mục là một snapshot đầy đủ. Spark tự đặt tên part. Đọc cả thư mục một ngày, tránh gộp nhiều snapshot.
  Chạy lại cùng mốc thay thế snapshot đó. Mỗi batch ghi bảng tạm Mongo rồi kiểm tra số dòng và tạo unique index
  trước khi đổi tên từng bảng. Các bảng có thể khác phiên bản nếu job lỗi giữa chừng.
- Mô hình lưu ở `/lambda/models/<name>/<version>/model`, bản cho Speed nằm ở volume
  `/models/<name>/<version>/{model,meta.json}`. Gắn volume chỉ đọc vào Speed, đặt ML_MODEL_DIR=/models.
  model_registry giữ (name, version), đường dẫn, ngày huấn luyện, metrics và trạng thái trained.
  Việc đánh dấu mô hình đang dùng cần tín hiệu nạp từ Speed.
- M1 dùng phương án Random Forest trong đặc tả vì image MLlib không có Isolation Forest tích hợp.
  Quy ước nhãn dương là volume_z ≥ 3 và biến động tuyệt đối sau 15 phút ≥ 0,5% (MOVE_PCT trong container).
  M2 dùng GBT, M3 K-Means với 3 cụm, M4a và M4b hồi quy tuyến tính. Dùng khoảng 20% cuối
  để đánh giá và chừa 15 phút giữa tập học và tập kiểm tra. M4a chỉ dùng giờ và năm nến trước.
  Chỉ số dự đoán trực tiếp do Speed tính. Chưa đánh giá từng mô hình theo từng cặp riêng.

## Kiểm thử

```sh
docker compose run --rm --no-deps --entrypoint /opt/spark/bin/spark-submit batch --master 'local[2]' --conf spark.sql.shuffle.partitions=2 /app/test_batch.py
```

Tham khảo các job tổng hợp OHLC và huấn luyện trong Spark/batch của repo tham khảo.
Dùng min_by và max_by theo thời gian để chọn đúng giá đầu và cuối khi dữ liệu bị chia phân vùng.

## Phân tích kỹ thuật và quan hệ giữa các coin

Để chạy nhóm `analytics`, cần có snapshot HDFS cùng ngày của bốn bảng nến và `spike_events`.
Dùng END_DATE của snapshot, không lấy lại dữ liệu từ sàn. Chạy lần lượt, tránh chạy
đồng thời các job ghi cùng bảng. Lệnh sau dùng trong Linux/WSL tại gốc repo.

```sh
docker compose build batch
export END_DATE=2026-12-27
docker compose run --rm --no-deps batch --job analytics
# Hoặc chọn riêng từng bước
docker compose run --rm --no-deps batch --job indicators
docker compose run --rm --no-deps -e MIN_SUPPORT=0.003 -e MIN_CONFIDENCE=0.1 batch --job fp-growth
docker compose run --rm --no-deps batch --job correlation
docker compose run --rm --no-deps --entrypoint /opt/spark/bin/spark-submit batch --master 'local[2]' --conf spark.sql.shuffle.partitions=2 /app/test_analytics.py
```

Kết quả ghi Parquet vào /lambda/curated theo cùng quy ước snapshot ở trên và
công bố sang MongoDB crypto. Mỗi lần chạy thay thế bảng tương ứng trong MongoDB.
Khi chạy riêng với ngày cũ, kiểm tra ngày đầu vào để tránh phục vụ các bảng lệch kỳ.

### Chỉ báo W-CHT-02

`technical_indicators` có khóa (symbol, interval, open_time_ms), mỗi nến đã đóng
có một dòng trên 1m, 5m, 15m và 1h. Đơn vị chu kỳ là số nến trên chính khung đó.
Mỗi chuỗi tính độc lập, tuần tự từ đầu snapshot, không đặt lại khi sang ngày mới.

| Chỉ báo | Cột | Cách tính |
|---|---|---|
| MA | sma_20 | Trung bình 20 giá đóng gần nhất gồm nến hiện tại |
| EMA | ema_12, ema_26 | Khởi tạo bằng SMA rồi dùng hệ số 2/(N+1) |
| BOLL | boll_lower, sma_20, boll_upper | SMA20 ± 2 độ lệch chuẩn tổng thể |
| RSI | rsi_14 | Wilder 14 thay đổi giá, quy ước 50 nếu cả hai trung bình bằng 0 |
| MACD | macd, macd_signal, macd_histogram | EMA12 trừ EMA26, EMA9 của MACD và hiệu hai đường |
| VOL | base_volume, quote_volume | Lượng coin và giá trị USDT của nến |

Giá trị chưa đủ dữ liệu là null. Ví dụ đường tín hiệu MACD bắt đầu ở nến 34.
Các chu kỳ là mặc định cố định. Job này phục vụ phân tích lịch sử, giữ nguyên hợp đồng đầu vào
MLlib hiện dùng của Speed và M2. Giá trị EMA ở đầu snapshot có thể khác biểu đồ dùng lịch sử dài hơn.

### FP-Growth

`frequent_itemsets` lưu các tập phổ biến (kể cả tập đơn) theo itemset_id và
`association_rules` lưu luật theo rule_id. Mỗi khoảng UTC 5 phút [t, t+5 phút)
là một giao dịch FP-Growth. Mỗi cặp xuất hiện tối đa một lần khi có sự kiện volume spike
sau cooldown, không phân biệt hướng. Giữ cả giỏ rỗng. Ngưỡng mặc định support 0,3%,
confidence 10%. Giảm ngưỡng có thể làm số tập phổ biến tăng rất nhanh.

- freq là số cửa sổ chứa toàn bộ tập. support = freq / windows.
- confidence(A → B) = số cửa sổ chứa cả A và B chia số cửa sổ chứa A.
- lift = confidence chia support của B. Giá trị trên 1 biểu thị đồng xuất hiện cao hơn mức độc lập.
- A → B diễn tả điều kiện trong cùng cửa sổ. Thứ tự thời gian và quan hệ nhân quả chưa được kiểm định.

### Coin Correlation

`coin_correlations` có khóa (period, symbol_a, symbol_b). Mỗi cặp chỉ có một chiều theo
thứ tự chữ cái. Pearson được tính trên lợi suất close(t)/close(t-5 phút)-1, ghép đúng
thời điểm UTC. Loại lợi suất bắc qua khoảng trống. Khi một chuỗi có phương sai bằng 0,
pearson là null. Cột samples, first_ms, last_ms cho biết số và phạm vi quan sát.
Các kỳ full, 30d và 7d đều kết thúc trước END_DATE. Mốc 7d và 30d tính theo giờ mở
nến, có dùng giá đóng nến trước ranh giới để tính lợi suất đầu kỳ.
