"""HTTP cho Spikelens. Một tiến trình chia sẻ bộ nhớ Kafka giữa các trình duyệt."""

import os
import threading
import time
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import APIRouter, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pymongo import MongoClient
from pymongo.errors import PyMongoError

from accounts import account_router
from dashboard import dashboard_router
from live import Market, SYMBOLS, consume

market = Market()
client = MongoClient(os.getenv("MONGO_URI", "mongodb://mongo:27017"), serverSelectionTimeoutMS=3000,
                     socketTimeoutMS=10000)
db = client.crypto
Interval = Literal["1m", "5m", "15m", "1h"]
Period = Literal["full", "7d", "30d"]
PROJECTION = {"_id": 0, "model_path": 0, "hdfs_path": 0}


@asynccontextmanager
async def lifespan(app):
    stop = threading.Event()
    thread = threading.Thread(target=consume, args=(market, stop), daemon=True)
    thread.start()
    yield
    stop.set()
    thread.join(timeout=3)
    client.close()


app = FastAPI(title="Spikelens", lifespan=lifespan)
api = APIRouter(prefix="/api/v1")


@app.middleware("http")
async def account_headers(request, call_next):
    if not request.url.path.startswith("/api/v1/account"):
        return await call_next(request)
    if request.method != "GET" and request.headers.get("x-spikelens") != "1":
        return JSONResponse({"detail": "Yêu cầu không hợp lệ"}, status_code=403)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(PyMongoError)
async def unavailable(request, exc):
    return JSONResponse({"detail": "MongoDB chưa sẵn sàng"}, status_code=503)


def pair(symbol):
    if symbol.upper() not in SYMBOLS:
        raise HTTPException(400, "Cặp giao dịch không hợp lệ")
    return symbol.upper()


def listing(name, filters, sort, limit):
    return {"data": list(db[name].find(filters, PROJECTION).sort(sort).limit(limit))}


def one(name, filters):
    item = db[name].find_one(filters, PROJECTION)
    if item is None:
        raise HTTPException(404, "Không tìm thấy bản ghi")
    return {"data": item}


@api.get("/symbols")
def available_symbols():
    return {"data": SYMBOLS}


@api.get("/live")
def live(symbol: str):
    return market.snapshot(pair(symbol), int(time.time() * 1000))


def series(name, symbol, start, end, limit, **other):
    if not 1 <= limit <= 1000 or start < 0 or end <= start or end > 2**63-1:
        raise HTTPException(400, "Kiểm tra khoảng thời gian và giới hạn 1–1000 dòng")
    query = dict(symbol=pair(symbol), open_time_ms={"$gte": start, "$lt": end})
    query.update({k: v for k, v in other.items() if v is not None})
    data = listing(name, query, [("open_time_ms", 1)], limit+1)["data"]
    return {"data": data[:limit], "next_from_ms": data[-1]["open_time_ms"] if len(data) > limit else None}


@api.get("/candles")
def candles(symbol: str, interval: Interval, from_ms: int, to_ms: int, limit: int = 500):
    result = series("ohlcv_"+interval, symbol, from_ms, to_ms, limit)
    for bar in result["data"]:
        bar["interval"] = interval
    return result


@api.get("/indicators")
def indicators(symbol: str, interval: Interval, from_ms: int, to_ms: int, limit: int = 500):
    return series("technical_indicators", symbol, from_ms, to_ms, limit, interval=interval)


@api.get("/bar-features")
def features(symbol: str, from_ms: int, to_ms: int, limit: int = 500):
    return series("bar_features", symbol, from_ms, to_ms, limit)


@api.get("/spikes")
def spikes(symbol: str, from_ms: int, to_ms: int, limit: int = 500,
           severity: Literal["medium","high"] | None = None,
           direction: Literal["buy","sell","mixed"] | None = None,
           kind: Literal["large_orders","crowd"] | None = None):
    return series("spike_events", symbol, from_ms, to_ms, limit, severity=severity,
                  direction=direction, kind=kind)


@api.get("/spikes/{symbol}/{open_time_ms}")
def spike(symbol: str, open_time_ms: int):
    return one("spike_events", {"symbol": pair(symbol), "open_time_ms": open_time_ms})


@api.get("/volume-baseline")
def baseline(symbol: str):
    return listing("volume_baseline", {"symbol": pair(symbol)}, [("hour_of_day", 1)], 24)


@api.get("/clusters")
def clusters(symbol: str | None = None, cluster: str | None = None):
    query = {"symbol": pair(symbol)} if symbol else {}
    if cluster:
        query["cluster"] = cluster
    return listing("coin_clusters", query, [("symbol", 1)], 200)


@api.get("/correlations")
def correlations(period: Period = "full", symbol: str | None = None, other: str | None = None):
    query = {"period": period}
    if other:
        if not symbol or pair(symbol) == pair(other):
            raise HTTPException(400, "Cần hai mã khác nhau")
        query["symbol_a"], query["symbol_b"] = sorted([pair(symbol), pair(other)])
    elif symbol:
        query["$or"] = [{"symbol_a": pair(symbol)}, {"symbol_b": pair(symbol)}]
    return listing("coin_correlations", query, [("pearson", -1)], 500)


@api.get("/itemsets")
def itemsets(symbol: str | None = None, min_support: float = Query(0, ge=0, le=1),
             limit: int = Query(50, ge=1, le=500)):
    query = {"support": {"$gte": min_support}}
    if symbol:
        query["items"] = pair(symbol)
    return listing("frequent_itemsets", query, [("support", -1), ("itemset_id", 1)], limit)


@api.get("/association-rules")
def rules(antecedent: str | None = None, consequent: str | None = None,
          min_confidence: float = Query(0, ge=0, le=1), min_lift: float = Query(0, ge=0),
          limit: int = Query(50, ge=1, le=500)):
    query = {"confidence": {"$gte": min_confidence}, "lift": {"$gte": min_lift}}
    for field, value in (("antecedent", antecedent), ("consequent", consequent)):
        if value:
            query[field] = pair(value)
    return listing("association_rules", query, [("lift", -1), ("rule_id", 1)], limit)


@api.get("/models")
def models(name: str | None = None):
    pipeline = [{"$match": {"name": name} if name else {}}, {"$sort": {"name": 1, "version": -1}},
                {"$group": {"_id": "$name", "row": {"$first": "$$ROOT"}}},
                {"$replaceWith": "$row"}, {"$project": PROJECTION}, {"$sort": {"name": 1}}]
    return {"data": list(db.model_registry.aggregate(pipeline))}


@api.get("/models/{name}/{version}")
def model(name: str, version: str):
    return one("model_registry", {"name": name, "version": version})


@api.get("/admin/batch-runs")
def runs(job: str | None = None, status: str | None = None, limit: int = Query(50, ge=1, le=500)):
    filters = {k: v for k, v in {"job": job, "status": status}.items() if v}
    return listing("batch_runs", filters, [("started_at", -1)], limit)


@api.get("/latest-spikes")
def latest_spikes(symbol: str):
    return listing("spike_events", {"symbol": pair(symbol)}, [("open_time_ms", -1)], 8)


@api.get("/history")
def history(symbol: str, interval: Interval = "1m", before: int | None = Query(None, ge=0, lt=2**63)):
    """Trang lịch sử mới nhất và chỉ báo khớp cùng mốc thời gian của từng nến."""
    symbol = pair(symbol)
    query = {"symbol": symbol}
    if before is not None:
        query["open_time_ms"] = {"$lt": before}
    desc = [("open_time_ms", -1)]
    rows = listing("ohlcv_"+interval, query, desc, 161)["data"]
    data = list(reversed(rows[:160]))
    events, last = [], None
    if data:
        start, last = data[0]["open_time_ms"], data[-1]["close_time_ms"]
        window = {"symbol": symbol, "open_time_ms": {"$gte": start, "$lte": last}}
        values = db.technical_indicators.find({**window, "interval": interval}, PROJECTION)
        by_time = {item["open_time_ms"]: item for item in values}
        for row in data:
            row["indicators"] = by_time.get(row["open_time_ms"])
        events = listing("spike_events", window, desc, 500)["data"]
    return dict(data=data, events=events, more=len(rows)>160)


api.include_router(account_router(db, pair))
api.include_router(dashboard_router(db, market, pair))
app.include_router(api)


@app.get("/login", include_in_schema=False)
@app.get("/account", include_in_schema=False)
@app.get("/chart", include_in_schema=False)
@app.get("/chart/{symbol}", include_in_schema=False)
@app.get("/history", include_in_schema=False)
@app.get("/models", include_in_schema=False)
@app.get("/analytics", include_in_schema=False)
def dashboard():
    return FileResponse("public/index.html")


app.mount("/", StaticFiles(directory="public", html=True))
