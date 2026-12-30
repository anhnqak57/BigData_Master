"""Ghép nến Batch, Speed và giao dịch mới cho giao diện Spikelens."""

import time
from collections import defaultdict
from typing import Literal

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from live import MINUTE, SYMBOLS

STEPS = {"1m": 1, "5m": 5, "15m": 15, "1h": 60}
HOUR = 60 * MINUTE
DAY = 24 * HOUR
OPTIONAL = ("volume_z", "volume_ratio", "trade_count_ratio", "avg_trade_size_ratio", "return_pct",
            "return_z", "anomaly_score", "up_prob_15m", "volume_forecast", "volume_vs_forecast",
            "volume_forecast_low", "volume_forecast_high", "price_forecast_15m", "price_forecast_15m_rmse")


def bar(row, symbol, start, closed):
    volume = row["quote_volume"]
    buy = row.get("taker_buy_quote_volume", row.get("buy", 0))
    result = {key: row[key] for key in ("open", "high", "low", "close", "trade_count")}
    result.update({key: row.get(key) for key in OPTIONAL})
    return dict(result, symbol=symbol, window_start_ms=start, quote_volume=volume,
                taker_buy_quote_volume=buy, taker_buy_ratio=buy / volume if volume else 0,
                history_bars=row.get("history_bars", 0), closed=closed)


def combine(symbol, interval, batch, speed, live, now, before, limit):
    """Ưu tiên Batch đã chốt, rồi Speed, rồi Kafka. Không cộng trùng phút khi đổi nguồn."""
    step = STEPS[interval] * MINUTE
    candles = {r["open_time_ms"]: bar(r, symbol, r["open_time_ms"], True) for r in batch}
    minutes = {r["open_time_ms"]: r for r in live}
    minutes.update({r["window_start_ms"]: r for r in speed})
    groups = defaultdict(list)
    for ts in sorted(minutes):
        start = ts - ts % step
        if start not in candles and start < before:
            groups[start].append(minutes[ts])
    for start, rows in groups.items():
        if step == MINUTE:
            value = rows[0]
        else:
            value = dict(open=rows[0]["open"], close=rows[-1]["close"],
                         high=max(r["high"] for r in rows), low=min(r["low"] for r in rows),
                         trade_count=sum(r["trade_count"] for r in rows),
                         quote_volume=sum(r["quote_volume"] for r in rows),
                         buy=sum(r.get("taker_buy_quote_volume", r.get("buy", 0)) for r in rows))
        candles[start] = bar(value, symbol, start, start + step <= now)
    return [candles[t] for t in sorted(candles) if t < before][-limit:]


def dashboard_router(db, market, pair):
    """Các truy vấn giới hạn theo SYMBOLS và mốc mở nến UTC, đơn vị mili giây."""
    router = APIRouter(prefix="/dashboard")

    def recent(symbol, interval, before, limit, now):
        step = STEPS[interval] * MINUTE
        end = ((before + step - 1) // step) * step
        table = db.bar_features if interval == "1m" else db["ohlcv_" + interval]
        batch = list(table.find({"symbol": symbol, "open_time_ms": {"$lt": before}}, {"_id": 0})
                     .sort("open_time_ms", -1).limit(limit))
        start = batch[0]["open_time_ms"] + step if batch else 0
        speed = db.speed_closed_bars.find(
            {"symbol": symbol, "window_start_ms": {"$gte": start, "$lt": end}}, {"_id": 0}
        ).sort("window_start_ms", -1).limit(limit * STEPS[interval])
        live = market.snapshot(symbol, now)["bars"]
        return combine(symbol, interval, batch, speed, live, now, before, limit)

    @router.get("/bars")
    def bars(symbol: str, interval: Literal["1m", "5m", "15m", "1h"] = "1m",
             before: int | None = Query(None, ge=0, le=2**53), limit: int = Query(160, ge=1, le=1500)):
        now = int(time.time() * 1000)
        return JSONResponse(recent(pair(symbol), interval, now + 1 if before is None else before, limit, now))

    @router.get("/snapshot")
    def snapshot():
        now = int(time.time() * 1000)
        state = market.snapshot(SYMBOLS[0], now)
        last = max((m["last_ms"] or 0 for m in state["markets"]), default=0)
        alerts = list(db.speed_alerts.find(
            {"symbol": {"$in": SYMBOLS}, "event_time_ms": {"$gte": now - 2 * DAY}},
            {"_id": 0, "message": 0}).sort("event_time_ms", -1).limit(300))
        # Chờ Speed qua watermark tối đa một phút để hiển thị chỉ số của nến vừa đóng.
        previous = now - now % MINUTE - MINUTE
        ready = db.speed_closed_bars.find_one(
            {"symbol": {"$in": SYMBOLS}, "window_start_ms": previous}, {"_id": 1})
        closed = previous if ready or not state["connected"] else previous - MINUTE
        for item in alerts:
            if item["direction"] not in ("buy", "sell"):
                item["direction"] = "mixed"
        return JSONResponse(dict(now=now, closed_ms=closed, last_event_ms=last or None, alerts=alerts, markets=state["markets"],
                                 trades=market.latest(now),
                                 live=bool(state["connected"] and last and now - last < MINUTE)))

    @router.get("/market")
    def heatmap(minutes: int = Query(45, ge=1, le=60), before: int | None = Query(None, ge=0, le=2**53)):
        now = int(time.time() * 1000)
        before = min(before or now, now - now % MINUTE)
        return JSONResponse({s: [b for b in recent(s, "1m", before, minutes, now)
                                 if b["window_start_ms"] >= before - minutes * MINUTE] for s in SYMBOLS})

    @router.get("/ticker")
    def ticker(symbol: str):
        now = int(time.time() * 1000)
        symbol = pair(symbol)
        bars = recent(symbol, "1m", now + 1, 1440, now)
        rows = [b for b in bars if b["window_start_ms"] > now - DAY]
        if not rows:
            return None
        return dict(symbol=symbol, minutes=len(rows), last=rows[-1]["close"],
                    change_pct_24h=(rows[-1]["close"] / rows[0]["open"] - 1) * 100,
                    high_24h=max(r["high"] for r in rows), low_24h=min(r["low"] for r in rows),
                    quote_volume_24h=sum(r["quote_volume"] for r in rows))

    @router.get("/overview")
    def overview(offset: int = Query(0, ge=-840, le=840)):
        now = int(time.time() * 1000)
        midnight = now - (now + offset * MINUTE) % DAY
        alerts = list(db.speed_alerts.find(
            {"symbol": {"$in": SYMBOLS}, "event_time_ms": {"$gte": min(midnight, now - 2 * HOUR)}},
            {"_id": 0, "event_time_ms": 1, "alert_type": 1}))
        today = [a for a in alerts if a["event_time_ms"] >= midnight]
        whales = [a for a in alerts if a["alert_type"] == "WHALE"]
        hottest = db.speed_closed_bars.find_one(
            {"symbol": {"$in": SYMBOLS}, "window_start_ms": {"$gte": now - HOUR}, "volume_z": {"$ne": None}},
            {"_id": 0, "symbol": 1, "volume_z": 1, "window_start_ms": 1}, sort=[("volume_z", -1)])
        return dict(alerts_today=len(today), spikes_today=sum(a["alert_type"] == "VOLUME_SPIKE" for a in today),
                    alerts_yesterday=None, hottest=hottest, whales_1h=sum(a["event_time_ms"] >= now - HOUR for a in whales),
                    whales_prev_1h=sum(now - 2 * HOUR <= a["event_time_ms"] < now - HOUR for a in whales),
                    quote_volume_24h=None, quote_volume_prev_24h=None)

    @router.get("/events")
    def events(symbol: str | None = None, from_ms: int = Query(0, ge=0, le=2**53),
               to_ms: int = Query(..., ge=0, le=2**53)):
        """Gộp sự kiện theo cặp và phút. Lợi suất tương lai chỉ có sau lần chạy Batch."""
        symbols = [pair(symbol)] if symbol else SYMBOLS
        span = {"$gte": from_ms, "$lt": to_ms}
        fields = ("symbol", "severity", "direction", "kind", "volume_z", "quote_volume",
                  "fwd_return_5m", "fwd_return_15m", "fwd_return_60m")
        events = {}
        for item in db.speed_alerts.find({"symbol": {"$in": symbols}, "alert_type": "VOLUME_SPIKE",
                                          "event_time_ms": span}):
            ts = item["event_time_ms"]
            values = {**item, **item["metrics"]}
            events[item["symbol"], ts] = dict(window_start_ms=ts, **{f: values.get(f) for f in fields})
        for row in db.spike_events.find({"symbol": {"$in": symbols}, "open_time_ms": span},
                                        {k: 1 for k in (*fields, "open_time_ms")}):
            ts = row["open_time_ms"]
            events[row["symbol"], ts] = dict(window_start_ms=ts, **{f: row.get(f) for f in fields})
        return JSONResponse(sorted(events.values(), key=lambda e: (-e["window_start_ms"], e["symbol"])))

    return router
