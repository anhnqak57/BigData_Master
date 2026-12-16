"""Thu thập dữ liệu thị trường Binance Spot và xuất JSON Lines."""

import argparse
import json
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


API_BASE = "https://data-api.binance.vision/api/v3"
DATA_TYPES = ("kline", "trade", "order_book")
INTERVALS = (
    "1s", "1m", "3m", "5m", "15m", "30m", "1h", "2h",
    "4h", "6h", "8h", "12h", "1d", "3d", "1w", "1M",
)
KLINE_FIELDS = (
    "open_time_ms", "open", "high", "low", "close", "base_volume",
    "close_time_ms", "quote_volume", "trade_count",
    "taker_buy_base_volume", "taker_buy_quote_volume",
)


def fetch_json(endpoint, **params):
    query = f"?{urlencode(params)}" if params else ""
    request = Request(f"{API_BASE}/{endpoint}{query}", headers={"Accept": "application/json"})

    for attempt in range(1, 4):
        delay = 2 ** (attempt - 1)
        try:
            with urlopen(request, timeout=15) as response:
                return json.load(response)
        except HTTPError as error:
            with error:
                retry_after = error.headers.get("Retry-After", "")
                detail = error.read(1024).decode("utf-8", errors="replace").strip()
            if error.code == 429 and retry_after.isdecimal():
                delay = max(delay, int(retry_after))
            retriable = error.code == 429 or 500 <= error.code < 600
            if attempt == 3 or not retriable or delay > 30:
                wait_info = f" (Retry-After: {retry_after})" if retry_after else ""
                raise RuntimeError(
                    f"{endpoint}: Binance HTTP {error.code}{wait_info}: {detail}"
                ) from error
        except (URLError, TimeoutError) as error:
            if attempt == 3:
                raise RuntimeError(f"{endpoint}: không kết nối được Binance ({error})") from error

        time.sleep(delay)


def collect_klines(symbol, args, server_time_ms):
    params = {"symbol": symbol, "interval": args.interval, "limit": args.kline_limit}
    if args.start is not None:
        params["startTime"] = args.start
    if args.end is not None:
        params["endTime"] = args.end

    rows = fetch_json("klines", **params)
    for row in rows:
        # Phần tử cuối của phản hồi kline là trường bỏ qua theo tài liệu Binance.
        candle = dict(zip(KLINE_FIELDS, row[:-1], strict=True))
        yield {
            **candle,
            "interval": args.interval,
            "closed_at_run_start": candle["close_time_ms"] < server_time_ms,
        }


def collect_trades(symbol, limit):
    rows = fetch_json("trades", symbol=symbol, limit=limit)
    for trade in rows:
        yield {
            "trade_id": trade["id"],
            "trade_time_ms": trade["time"],
            "price": trade["price"],
            "quantity": trade["qty"],
            "quote_quantity": trade["quoteQty"],
            "buyer_is_maker": trade["isBuyerMaker"],
        }


def collect_order_book(symbol, limit):
    book = fetch_json("depth", symbol=symbol, limit=limit)
    yield {
        "last_update_id": book["lastUpdateId"],
        "bids": book["bids"],
        "asks": book["asks"],
    }


def collect_records(args):
    server_time_ms = fetch_json("time")["serverTime"] if "kline" in args.types else None

    for symbol in args.symbols:
        for data_type in args.types:
            if data_type == "kline":
                rows = collect_klines(symbol, args, server_time_ms)
            elif data_type == "trade":
                rows = collect_trades(symbol, args.trade_limit)
            else:
                rows = collect_order_book(symbol, args.depth_limit)

            # Các bản ghi từ cùng một phản hồi dùng chung thời điểm thu thập.
            fetched_at_ms = None
            for row in rows:
                if fetched_at_ms is None:
                    fetched_at_ms = time.time_ns() // 1_000_000
                yield {
                    "source": "binance_spot",
                    "type": data_type,
                    "symbol": symbol,
                    "fetched_at_ms": fetched_at_ms,
                    "data": row,
                }


def write_jsonl(output, records):
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    count = 0
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", newline="\n", dir=output.parent,
            prefix=".binance-", suffix=".tmp", delete=False,
        ) as temporary:
            temporary_path = Path(temporary.name)
            for record in records:
                temporary.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")))
                temporary.write("\n")
                count += 1
        temporary_path.replace(output)
        return count
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def utc_timestamp(value):
    try:
        if len(value) == 10:
            parsed = datetime.strptime(value, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        else:
            if value.endswith("Z"):
                value = value[:-1] + "+00:00"
            parsed = datetime.fromisoformat(value)
            if parsed.tzinfo is None:
                raise ValueError("missing time zone")
        return int(parsed.timestamp() * 1000)
    except (ValueError, OverflowError) as error:
        raise argparse.ArgumentTypeError(
            "dùng YYYY-MM-DD (UTC) hoặc ISO 8601 có múi giờ, ví dụ 2026-01-01T00:00:00Z"
        ) from error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--symbols", nargs="+", default=["BTCUSDT", "ETHUSDT"],
                        help="danh sách cặp giao dịch Binance Spot, cách nhau bằng dấu cách")
    parser.add_argument("--types", nargs="+", choices=DATA_TYPES, default=DATA_TYPES,
                        help="loại dữ liệu cần lấy, mặc định lấy cả ba")
    parser.add_argument("--interval", choices=INTERVALS, default="1m",
                        help="khung nến, mặc định 1m")
    parser.add_argument("--kline-limit", type=int, default=5,
                        help="số nến tối đa mỗi cặp, từ 1 đến 1000")
    parser.add_argument("--trade-limit", type=int, default=5,
                        help="số giao dịch tối đa mỗi cặp, từ 1 đến 1000")
    parser.add_argument("--depth-limit", type=int, default=5,
                        help="số mức giá tối đa mỗi bên của sổ lệnh, từ 1 đến 5000")
    parser.add_argument("--start", type=utc_timestamp, help="mốc bắt đầu cho truy vấn nến")
    parser.add_argument("--end", type=utc_timestamp, help="mốc kết thúc cho truy vấn nến")
    parser.add_argument("--output", required=True, type=Path, help="đường dẫn file JSONL")
    args = parser.parse_args()

    args.symbols = list(dict.fromkeys(symbol.strip().upper() for symbol in args.symbols))
    args.types = list(dict.fromkeys(args.types))
    if "" in args.symbols:
        parser.error("--symbols không được chứa cặp trống")
    for flag, value, maximum in (
        ("--kline-limit", args.kline_limit, 1000),
        ("--trade-limit", args.trade_limit, 1000),
        ("--depth-limit", args.depth_limit, 5000),
    ):
        if not 1 <= value <= maximum:
            parser.error(f"{flag} phải từ 1 đến {maximum}")
    if "kline" not in args.types and (args.start is not None or args.end is not None):
        parser.error("--start và --end chỉ áp dụng khi lấy kline")
    if args.start is not None and args.end is not None and args.start > args.end:
        parser.error("--start phải nhỏ hơn hoặc bằng --end")

    try:
        count = write_jsonl(args.output, collect_records(args))
    except (OSError, RuntimeError, ValueError, KeyError, TypeError) as error:
        print(f"Thu thập thất bại: {error}", file=sys.stderr)
        return 1

    print(f"Đã ghi {count} bản ghi vào {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
