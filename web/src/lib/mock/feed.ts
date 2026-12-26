// Nguồn dữ liệu giả lập cho đợt 1 (đặc tả 11.5): sinh nến 1 phút cho 16 cặp ngay trong trình duyệt,
// đóng vai Speed (bảng chỉ số, cảnh báo) cho tới khi có Backend web. Không phải dữ liệu thị trường.
import type { Feed, Snapshot, SymbolMeta } from '../feed'
import { createAccountApi, type MockStorage } from './account'
import { createHistoryApi } from './history'
import { later, type MockContext } from './shared'
import { MINUTE_MS, PERIOD_MINUTES, type Alert, type Bar, type Overview, type Period, type Ticker } from '../types'
import { aggregate, evaluate, withMetrics, type RawBar } from './rule'

// [cặp, giá khởi điểm, khối lượng USDT mỗi phút, biến động % mỗi phút]
const SYMBOLS: [string, number, number, number][] = [
  ['BTCUSDT', 44_500, 900_000, 0.04],
  ['ETHUSDT', 2_400, 520_000, 0.05],
  ['BNBUSDT', 310, 140_000, 0.05],
  ['XRPUSDT', 0.62, 160_000, 0.06],
  ['TRXUSDT', 0.105, 60_000, 0.04],
  ['SOLUSDT', 98, 300_000, 0.08],
  ['ADAUSDT', 0.52, 90_000, 0.07],
  ['LINKUSDT', 15.2, 80_000, 0.08],
  ['LTCUSDT', 72, 60_000, 0.07],
  ['AVAXUSDT', 36, 85_000, 0.09],
  ['DOTUSDT', 7.1, 50_000, 0.08],
  ['DOGEUSDT', 0.082, 150_000, 0.12],
  ['SHIBUSDT', 0.0000098, 70_000, 0.13],
  ['PEPEUSDT', 0.0000012, 110_000, 0.15],
  ['SUIUSDT', 1.3, 95_000, 0.12],
  ['WIFUSDT', 0.35, 75_000, 0.14],
]

// 48 giờ để so được "hôm nay với hôm qua" và "24 giờ với 24 giờ trước".
const HISTORY_MINUTES = 2 * 1440
const DAY_MS = 1440 * MINUTE_MS
const HOUR_MS = 60 * MINUTE_MS
const SPIKE_CHANCE = 0.004
const WHALE_THRESHOLD = 500_000

interface SymbolState {
  meta: SymbolMeta
  price: number
  baseVolume: number
  volatility: number
  /** Nến 1 phút đã đóng, cũ trước mới sau. */
  bars: Bar[]
  /** Nến của phút hiện tại, đã sinh sẵn; nến đang chạy là một phần của nó theo thời gian đã trôi. */
  target: RawBar
  /** Giá trị lệnh lớn nhất của phút hiện tại nếu đủ ngưỡng cá voi, kèm bên chủ động. */
  whale: { quote: number; buy: boolean } | null
}

function gauss(): number {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())
}

function floorMinute(ms: number): number {
  return Math.floor(ms / MINUTE_MS) * MINUTE_MS
}

/** Số chữ số thập phân để giá có khoảng 5 chữ số có nghĩa, tối thiểu 2. */
function precisionOf(price: number): number {
  return Math.max(2, 4 - Math.floor(Math.log10(price)))
}

type Seed = Pick<SymbolState, 'meta' | 'price' | 'baseVolume' | 'volatility'>

/** Sinh nến của phút `minuteMs`, nối tiếp từ giá đóng cửa hiện tại của cặp. */
function nextTarget(state: Seed, minuteMs: number): Pick<SymbolState, 'target' | 'whale' | 'price'> {
  const spike = Math.random() < SPIKE_CHANCE
  const largeOrders = spike && Math.random() < 0.5
  const side = Math.random() < 0.5 ? 1 : -1
  const volumeMult = Math.exp(gauss() * 0.3) * (spike ? 4 + Math.random() * 8 : 1)
  // Đột biến kiểu lệnh lớn giữ số lệnh gần mức thường; kiểu đám đông thì số lệnh tăng theo khối lượng.
  const countMult = Math.exp(gauss() * 0.15) * (spike ? (largeOrders ? 1.2 : volumeMult) : Math.sqrt(volumeMult))
  const returnPct = gauss() * state.volatility + (spike ? side * state.volatility * (2 + Math.random() * 3) : 0)
  const open = state.price
  const close = open * (1 + returnPct / 100)
  const wick = () => (Math.abs(gauss()) * state.volatility) / 200
  const quote_volume = state.baseVolume * volumeMult
  const buyRatio = Math.min(0.95, Math.max(0.05, 0.5 + gauss() * 0.06 + (spike ? side * 0.22 : 0)))
  const target: RawBar = {
    symbol: state.meta.symbol,
    window_start_ms: minuteMs,
    open,
    close,
    high: Math.max(open, close) * (1 + wick()),
    low: Math.min(open, close) * (1 - wick()),
    quote_volume,
    trade_count: Math.max(1, Math.round((state.baseVolume / 450) * countMult)),
    taker_buy_quote_volume: quote_volume * buyRatio,
  }
  const largest = quote_volume * 0.4
  const whale = largeOrders && largest >= WHALE_THRESHOLD ? { quote: largest, buy: side > 0 } : null
  return { target, whale, price: close }
}

/** Nến đang chạy: phần `fraction` (0..1) của nến đã sinh sẵn cho phút hiện tại. */
function runningBar(state: SymbolState, fraction: number): Bar {
  const { target } = state
  const wiggle = (target.high - target.low) * 0.25 * Math.sin(fraction * 11) * (1 - fraction)
  const close = target.open + (target.close - target.open) * fraction + wiggle
  return {
    ...withMetrics(target, []),
    close,
    high: Math.max(target.open, close, target.open + (target.high - target.open) * fraction),
    low: Math.min(target.open, close, target.open + (target.low - target.open) * fraction),
    quote_volume: target.quote_volume * fraction,
    trade_count: Math.round(target.trade_count * fraction),
    taker_buy_quote_volume: target.taker_buy_quote_volume * fraction,
    history_bars: Math.min(state.bars.length, 60),
    return_pct: null,
    closed: false,
  }
}

export function createMockFeed({ storage = localStorage }: { models?: boolean; storage?: MockStorage } = {}): Feed {
  const states = new Map<string, SymbolState>()
  const lastAlertMs = new Map<string, number>()
  const listeners = new Set<() => void>()
  const barListeners = new Set<{ symbol: string; period: Period; listener: (bar: Bar) => void }>()
  let alerts: Alert[] = []
  let currentMinute = floorMinute(Date.now()) - HISTORY_MINUTES * MINUTE_MS

  for (const [symbol, price, baseVolume, volatility] of SYMBOLS) {
    const seed = { meta: { symbol, price_precision: precisionOf(price) }, price, baseVolume, volatility }
    states.set(symbol, { ...seed, bars: [], ...nextTarget(seed, currentMinute) })
  }

  const liveStartMs = currentMinute
  const stateOf = (symbol: string): SymbolState => {
    const state = states.get(symbol)
    if (!state) throw new Error(`Không có cặp ${symbol}`)
    return state
  }
  const ctx: MockContext = {
    symbols: () => [...states.values()].map((state) => state.meta),
    closedMs: () => currentMinute - MINUTE_MS,
    // Chưa có kho lưu trữ: khoảng [archiveStartMs, liveStartMs) rỗng.
    archiveStartMs: liveStartMs,
    liveStartMs,
    archive: () => [],
    live: (symbol) => stateOf(symbol).bars,
    alerts: () => alerts,
    clusters: () => [],
    publish: () => publish(snapshot.status),
  }
  const account = createAccountApi(ctx, storage)

  const snapshotOf = (status: Snapshot['status']): Snapshot => ({
    status,
    alerts,
    closed_ms: ctx.closedMs(),
    session: account.session(),
    my_alerts: account.myAlerts(),
  })
  let snapshot = snapshotOf({ state: 'connecting', last_event_ms: null })

  function closeMinute(): void {
    const closedBars: Bar[] = []
    for (const state of states.values()) {
      const bar = withMetrics(state.target, state.bars)
      // shortcut: không cắt nến cũ vì live() hứa giữ từ liveStartMs; cắt khi một tab cần chạy nhiều ngày.
      state.bars.push(bar)
      closedBars.push(bar)

      const fresh = evaluate(bar, lastAlertMs)
      if (state.whale) {
        const key = `WHALE|${bar.symbol}`
        lastAlertMs.set(key, bar.window_start_ms)
        fresh.push({
          alert_id: `${key}|${bar.window_start_ms}`,
          alert_type: 'WHALE',
          symbol: bar.symbol,
          event_time_ms: bar.window_start_ms,
          severity: state.whale.quote >= 2 * WHALE_THRESHOLD ? 'high' : 'medium',
          direction: state.whale.buy ? 'buy' : 'sell',
          metrics: { quote_quantity: state.whale.quote, vwap: bar.close, threshold: WHALE_THRESHOLD },
        })
      }
      if (fresh.length) alerts = [...fresh, ...alerts]

      for (const sub of barListeners) {
        if (sub.symbol !== bar.symbol) continue
        const span = PERIOD_MINUTES[sub.period] * MINUTE_MS
        const start = Math.floor(bar.window_start_ms / span) * span
        const bucket = aggregate(state.bars.filter((b) => b.window_start_ms >= start), PERIOD_MINUTES[sub.period])
        sub.listener(bucket[bucket.length - 1])
      }
      Object.assign(state, nextTarget(state, currentMinute + MINUTE_MS))
    }
    currentMinute += MINUTE_MS
    account.onMinuteClosed(closedBars)
  }

  function withRunning(state: SymbolState, period: Period, now: number): Bar[] {
    const fraction = Math.min(1, Math.max(0, (now - currentMinute) / MINUTE_MS))
    return aggregate([...state.bars, runningBar(state, fraction)], PERIOD_MINUTES[period])
  }

  function publish(status: Snapshot['status']): void {
    snapshot = snapshotOf(status)
    for (const listener of listeners) listener()
  }

  function tick(): void {
    const now = Date.now()
    if (!navigator.onLine) {
      if (snapshot.status.state !== 'offline') publish({ ...snapshot.status, state: 'offline' })
      return
    }
    const wasLive = snapshot.status.state === 'live'
    const closedBefore = currentMinute
    // Vòng lặp cũng là phần "tải bù": sau khi mất kết nối hoặc tab ngủ, các phút đã lỡ được đóng lần lượt
    // và từng nến đã đóng được gửi tới biểu đồ đang mở.
    while (currentMinute < floorMinute(now)) closeMinute()

    for (const sub of barListeners) {
      const state = states.get(sub.symbol)
      if (state) sub.listener(withRunning(state, sub.period, now).at(-1)!)
    }
    if (!wasLive || closedBefore !== currentMinute) publish({ state: 'live', last_event_ms: now })
    // Giữa hai lần phát chỉ ghi lại mốc nhận dữ liệu, không tạo snapshot mới để các màn không vẽ lại mỗi giây.
    else snapshot.status.last_event_ms = now
  }

  // Sinh lịch sử ngay khi tạo; tick đầu tiên chuyển trạng thái sang "live".
  while (currentMinute < floorMinute(Date.now())) closeMinute()
  snapshot = snapshotOf(snapshot.status)
  setInterval(tick, 1000)
  setTimeout(tick, 0)

  return {
    ...createHistoryApi(ctx),
    ...account,
    getModels: () => later(() => []),
    getClusters: () => later(ctx.clusters),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    symbols: ctx.symbols,
    getBars: (symbol, period, { before, limit = 1500 } = {}) =>
      later(() => {
        const bars = withRunning(stateOf(symbol), period, Date.now())
        return (before === undefined ? bars : bars.filter((bar) => bar.window_start_ms < before)).slice(-limit)
      }),
    onBar(symbol, period, listener) {
      const sub = { symbol, period, listener }
      barListeners.add(sub)
      return () => barListeners.delete(sub)
    },
    getMarket: (minutes) =>
      later(() => Object.fromEntries([...states].map(([symbol, state]) => [symbol, state.bars.slice(-minutes)]))),
    getOverview: () =>
      later((): Overview => {
        const now = Date.now()
        const midnight = new Date(now).setHours(0, 0, 0, 0)
        const count = (from: number, to: number, type?: Alert['alert_type']) =>
          alerts.filter((a) => a.event_time_ms >= from && a.event_time_ms < to && (!type || a.alert_type === type)).length
        const volume = (from: number, to: number) => {
          let sum = 0
          for (const state of states.values())
            for (const bar of state.bars) if (bar.window_start_ms >= from && bar.window_start_ms < to) sum += bar.quote_volume
          return sum
        }
        let hottest: Overview['hottest'] = null
        for (const state of states.values())
          for (const bar of state.bars.slice(-60))
            if (bar.volume_z !== null && (!hottest || bar.volume_z > hottest.volume_z))
              hottest = { symbol: bar.symbol, volume_z: bar.volume_z, window_start_ms: bar.window_start_ms }
        return {
          alerts_today: count(midnight, now),
          // So với hôm qua tính đến cùng giờ, để hai con số cùng độ dài thời gian.
          alerts_yesterday: count(midnight - DAY_MS, now - DAY_MS),
          spikes_today: count(midnight, now, 'VOLUME_SPIKE'),
          hottest,
          quote_volume_24h: volume(now - DAY_MS, now),
          quote_volume_prev_24h: volume(now - 2 * DAY_MS, now - DAY_MS),
          whales_1h: count(now - HOUR_MS, now, 'WHALE'),
          whales_prev_1h: count(now - 2 * HOUR_MS, now - HOUR_MS, 'WHALE'),
        }
      }),
    getTicker: (symbol) =>
      later((): Ticker => {
        const state = stateOf(symbol)
        const day = state.bars.slice(-1440)
        const last = runningBar(state, Math.min(1, (Date.now() - currentMinute) / MINUTE_MS)).close
        return {
          symbol,
          last,
          change_pct_24h: (last / day[0].open - 1) * 100,
          high_24h: Math.max(...day.map((bar) => bar.high)),
          low_24h: Math.min(...day.map((bar) => bar.low)),
          quote_volume_24h: day.reduce((sum, bar) => sum + bar.quote_volume, 0),
        }
      }),
  }
}
