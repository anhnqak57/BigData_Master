// Nguồn dữ liệu giả lập cho đợt 1 (đặc tả 11.5): ghép nến 1 phút của 16 cặp ngay trong trình duyệt,
// đóng vai Speed (bảng chỉ số, cảnh báo) cho tới khi có Backend web. Không phải dữ liệu thị trường.
import type { Feed, Snapshot, SymbolMeta } from '../feed'
import { createAccountApi, type MockStorage } from './account'
import { createHistoryApi } from './history'
import { later, type MockContext } from './shared'
import { MINUTE_MS, PERIOD_MINUTES, type Alert, type Bar, type CoinCluster, type Overview, type Period, type Ticker } from '../types'
import { clusterCoins, modelRegistry, scoreBar } from './models'
import { aggregate, BASELINE_BARS, COOLDOWN_MS, evaluate, withMetrics } from './rule'
import { PAIRS, series, WHALE_THRESHOLD, type Minute } from './series'

// 48 giờ để so được "hôm nay với hôm qua" và "24 giờ với 24 giờ trước".
const HISTORY_MINUTES = 2 * 1440
const DAY_MS = 1440 * MINUTE_MS
const HOUR_MS = 60 * MINUTE_MS
// Cùng cửa sổ trực tiếp thành 30 ngày.
const ARCHIVE_MS = 28 * DAY_MS

interface SymbolState {
  meta: SymbolMeta
  source: Generator<Minute, never>
  /** 60 nến ngay trước cửa sổ trực tiếp, để nến đầu cửa sổ đã đủ lịch sử. */
  warm: Bar[]
  /** Nến 1 phút đã đóng, cũ trước mới sau. */
  bars: Bar[]
  /** Nến của phút hiện tại, đã sinh sẵn; nến đang chạy là một phần của nó theo thời gian đã trôi. */
  next: Minute
}

function floorMinute(ms: number): number {
  return Math.floor(ms / MINUTE_MS) * MINUTE_MS
}

/** Số chữ số thập phân để giá có khoảng 5 chữ số có nghĩa, tối thiểu 2. */
function precisionOf(price: number): number {
  return Math.max(2, 4 - Math.floor(Math.log10(price)))
}

/** Nến đang chạy: phần `fraction` (0..1) của nến đã sinh sẵn cho phút hiện tại. */
function runningBar(state: SymbolState, fraction: number): Bar {
  const target = state.next.raw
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
    history_bars: BASELINE_BARS,
    return_pct: null,
    closed: false,
  }
}

/** Cảnh báo mặc định của một phút đã đóng, kể cả cá voi; `lastAlertMs` giữ cooldown. */
function alertsOf(bar: Bar, whale: Minute['whale'], lastAlertMs: Map<string, number>): Alert[] {
  const alerts = evaluate(bar, lastAlertMs)
  const whaleKey = `WHALE|${bar.symbol}`
  if (whale && bar.window_start_ms - (lastAlertMs.get(whaleKey) ?? -Infinity) >= COOLDOWN_MS) {
    lastAlertMs.set(whaleKey, bar.window_start_ms)
    alerts.push({
      alert_id: `${whaleKey}|${bar.window_start_ms}`,
      alert_type: 'WHALE',
      symbol: bar.symbol,
      event_time_ms: bar.window_start_ms,
      severity: whale.quote >= 2 * WHALE_THRESHOLD ? 'high' : 'medium',
      direction: whale.buy ? 'buy' : 'sell',
      metrics: { quote_quantity: whale.quote, vwap: bar.close, threshold: WHALE_THRESHOLD },
    })
  }
  return alerts
}

export function createMockFeed({
  models = true,
  storage = localStorage,
}: { models?: boolean; storage?: MockStorage } = {}): Feed {
  const states = new Map<string, SymbolState>()
  const lastAlertMs = new Map<string, number>()
  const listeners = new Set<() => void>()
  const barListeners = new Set<{ symbol: string; period: Period; listener: (bar: Bar) => void }>()
  let alerts: Alert[] = []
  let currentMinute = floorMinute(Date.now()) - HISTORY_MINUTES * MINUTE_MS
  const liveStartMs = currentMinute
  const archiveStartMs = liveStartMs - ARCHIVE_MS
  // Mốc đầu chuỗi cố định trong ngày để hai lần tải trang cho cùng nến.
  const todayMs = Math.floor(Date.now() / DAY_MS) * DAY_MS
  const seriesStartMs = todayMs - 31 * DAY_MS

  const closedBar = ({ raw }: Minute, history: Bar[]): Bar => {
    const bar = withMetrics(raw, history)
    if (models) scoreBar(bar, history)
    return bar
  }

  /** Nến đã đóng trong [fromMs, toMs) kèm 60 nến mồi đứng trước; `source` dừng ngay tại `toMs`. */
  function replay(
    source: Generator<Minute, never>,
    fromMs: number,
    toMs: number,
    whales?: Map<number, Minute['whale']>,
  ): Bar[] {
    // Thêm một phút để cả 60 nến mồi đều có return_pct.
    const warmMs = fromMs - (BASELINE_BARS + 1) * MINUTE_MS
    const bars: Bar[] = []
    for (let ms = seriesStartMs; ms < toMs; ms += MINUTE_MS) {
      const minute = source.next().value
      if (ms < warmMs) continue
      bars.push(closedBar(minute, bars))
      if (minute.whale) whales?.set(ms, minute.whale)
    }
    return bars.slice(1)
  }

  for (const pair of PAIRS) {
    const [symbol, price] = pair
    const source = series(pair, seriesStartMs)
    // Sinh 120 nến, mồi cooldown bằng 60 nến sau: chúng đã đủ lịch sử nên ra cùng z-score với kho.
    const whales = new Map<number, Minute['whale']>()
    const warm = replay(source, liveStartMs - BASELINE_BARS * MINUTE_MS, liveStartMs, whales).slice(BASELINE_BARS)
    for (const bar of warm) alertsOf(bar, whales.get(bar.window_start_ms) ?? null, lastAlertMs)
    const meta = { symbol, price_precision: precisionOf(price) }
    states.set(symbol, { meta, source, warm, bars: [], next: source.next().value })
  }

  const stateOf = (symbol: string): SymbolState => {
    const state = states.get(symbol)
    if (!state) throw new Error(`Không có cặp ${symbol}`)
    return state
  }
  // Kho không đổi theo thời gian nên giữ được bản gần nhất; chỉ một cặp để khỏi tốn bộ nhớ.
  let cached: { symbol: string; bars: Bar[] } | undefined
  function archive(symbol: string): Bar[] {
    if (cached?.symbol === symbol) return cached.bars
    const pair = PAIRS.find(([name]) => name === symbol)
    if (!pair) throw new Error(`Không có cặp ${symbol}`)
    const bars = replay(series(pair, seriesStartMs), archiveStartMs, liveStartMs).slice(BASELINE_BARS)
    cached = { symbol, bars }
    return bars
  }

  let clusters: CoinCluster[] = []
  const ctx: MockContext = {
    symbols: () => [...states.values()].map((state) => state.meta),
    closedMs: () => currentMinute - MINUTE_MS,
    archiveStartMs,
    liveStartMs,
    archive,
    live: (symbol) => stateOf(symbol).bars,
    alerts: () => alerts,
    clusters: () => clusters,
    publish: () => publish(snapshot.status),
  }
  // Cụm của ngày D tính từ nến ngày D-1, nên lùi từng ngày để tìm ngày cặp vào cụm.
  let joined: { firstDayMs: number; atMs: Map<string, number> } | undefined
  function memberSinceMs(symbol: string, fromMs: number): number {
    const firstDayMs = Math.floor(Math.max(fromMs, archiveStartMs) / DAY_MS) * DAY_MS
    if (!joined || firstDayMs < joined.firstDayMs) {
      const atMs = new Map(clusters.map((coin) => [coin.symbol, todayMs]))
      // Sinh lại nến tốn thời gian nên chỉ làm khi có quy tắc theo cụm cần tới.
      const past = PAIRS.map(
        (pair) => [pair[0], replay(series(pair, seriesStartMs), firstDayMs - DAY_MS, todayMs - DAY_MS)] as const,
      )
      for (let dayMs = todayMs - DAY_MS; dayMs >= firstDayMs; dayMs -= DAY_MS) {
        const market = new Map(
          past.map(([name, bars]) => [
            name,
            bars.filter((bar) => bar.window_start_ms >= dayMs - DAY_MS && bar.window_start_ms < dayMs),
          ]),
        )
        // Cụm chỉ xếp theo độ biến động nên không cần cảnh báo.
        for (const then of clusterCoins(market, [])) {
          const same = clusters.some((now) => now.symbol === then.symbol && now.cluster === then.cluster)
          if (same && atMs.get(then.symbol) === dayMs + DAY_MS) atMs.set(then.symbol, dayMs)
        }
      }
      joined = { firstDayMs, atMs }
    }
    return joined.atMs.get(symbol) ?? todayMs
  }

  /** Nến đã đóng của một cặp từ `fromMs` (không quá đầu kho) tới nay; cặp lạ thì rỗng. */
  function barsSince(symbol: string, fromMs: number): Bar[] {
    const state = states.get(symbol)
    const pair = PAIRS.find(([name]) => name === symbol)
    if (!state || !pair) return []
    if (fromMs >= liveStartMs) return state.bars
    const gapMs = floorMinute(Math.max(fromMs, archiveStartMs))
    return replay(series(pair, seriesStartMs), gapMs, liveStartMs).slice(BASELINE_BARS).concat(state.bars)
  }
  const account = createAccountApi(ctx, storage, memberSinceMs)

  const snapshotOf = (status: Snapshot['status']): Snapshot => ({
    status,
    alerts,
    closed_ms: ctx.closedMs(),
    session: account.session(),
    my_alerts: account.myAlerts(),
  })
  let snapshot = snapshotOf({ state: 'connecting', last_event_ms: null })

  /** Đóng phút hiện tại và trả nến của mọi cặp. */
  function closeMinute(): Bar[] {
    const closedBars: Bar[] = []
    for (const state of states.values()) {
      const { whale } = state.next
      const history = state.bars.length < BASELINE_BARS ? [...state.warm, ...state.bars] : state.bars
      const bar = closedBar(state.next, history)
      // shortcut: không cắt nến cũ vì live() hứa giữ từ liveStartMs; cắt khi một tab cần chạy nhiều ngày.
      state.bars.push(bar)
      closedBars.push(bar)

      const fresh = alertsOf(bar, whale, lastAlertMs)
      if (fresh.length) alerts = [...fresh, ...alerts]

      for (const sub of barListeners) {
        if (sub.symbol !== bar.symbol) continue
        const span = PERIOD_MINUTES[sub.period] * MINUTE_MS
        const start = Math.floor(bar.window_start_ms / span) * span
        const bucket = aggregate(state.bars.filter((b) => b.window_start_ms >= start), PERIOD_MINUTES[sub.period])
        sub.listener(bucket[bucket.length - 1])
      }
      state.next = state.source.next().value
    }
    currentMinute += MINUTE_MS
    return closedBars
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
    while (currentMinute < floorMinute(now)) account.onMinuteClosed(closeMinute())

    for (const sub of barListeners) {
      const state = states.get(sub.symbol)
      if (state) sub.listener(withRunning(state, sub.period, now).at(-1)!)
    }
    if (!wasLive || closedBefore !== currentMinute) publish({ state: 'live', last_event_ms: now })
    // Giữa hai lần phát chỉ ghi lại mốc nhận dữ liệu, không tạo snapshot mới để các màn không vẽ lại mỗi giây.
    else snapshot.status.last_event_ms = now
  }

  // Sinh lịch sử ngay khi tạo; tick đầu tiên chuyển trạng thái sang "live".
  const startUp: Bar[][] = []
  while (currentMinute < floorMinute(Date.now())) startUp.push(closeMinute())
  // M3 chạy theo ngày (đặc tả 6.2): chỉ dùng nến của ngày UTC hôm trước, nên tải lúc nào trong ngày cũng ra cùng cụm.
  if (models) {
    const yesterday = new Map(
      [...states].map(([symbol, state]) => [
        symbol,
        state.bars.filter((bar) => bar.window_start_ms >= todayMs - DAY_MS && bar.window_start_ms < todayMs),
      ]),
    )
    // Cooldown tính lại từ đầu ngày: chuỗi cảnh báo trực tiếp phụ thuộc lúc tải trang.
    const cooldown = new Map<string, number>()
    clusters = clusterCoins(yesterday, [...yesterday.values()].flat().flatMap((bar) => evaluate(bar, cooldown)))
  }
  // Báo sau khi phân cụm, để quy tắc theo cụm biết phạm vi ngay từ phút chạy bù đầu tiên.
  account.catchUp(barsSince)
  for (const bars of startUp) account.onMinuteClosed(bars)
  snapshot = snapshotOf(snapshot.status)
  setInterval(tick, 1000)
  setTimeout(tick, 0)

  return {
    ...createHistoryApi(ctx),
    ...account,
    getModels: () => later(() => (models ? modelRegistry(todayMs - 3 * HOUR_MS) : [])),
    getClusters: () => later(ctx.clusters),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    symbols: ctx.symbols,
    getBars: (symbol, period, { before = Infinity, limit = 1500 } = {}) =>
      later(() => {
        const state = stateOf(symbol)
        const recent = [...state.bars, runningBar(state, Math.min(1, Math.max(0, (Date.now() - currentMinute) / MINUTE_MS)))]
        const pick = (minutes: Bar[]) =>
          aggregate(minutes, PERIOD_MINUTES[period]).filter((bar) => bar.window_start_ms < before)
        let bars = pick(recent)
        // "<=" vì khung gộp đầu cửa sổ trực tiếp có thể thiếu phút; chỉ đụng kho khi thật sự cần.
        if (bars.length <= limit) bars = pick([...archive(symbol), ...recent])
        return bars.slice(-limit)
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
