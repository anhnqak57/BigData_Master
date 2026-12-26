import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { makeBar, T0 } from '@/test/bars'
import { createMemoryStorage } from '@/test/memoryStorage'
import { MINUTE_MS, type Bar } from '../types'
import { createMockFeed } from './feed'
import { evaluate, withMetrics } from './rule'

const NOW = Date.UTC(2026, 11, 26, 12, 0, 30)
const DAY_MS = 1440 * MINUTE_MS
const MODEL_FIELDS = [
  'anomaly_score', 'up_prob_15m', 'volume_forecast', 'volume_forecast_low', 'volume_forecast_high',
  'volume_vs_forecast', 'price_forecast_15m', 'price_forecast_15m_rmse',
] as const

const realTimeout = globalThis.setTimeout

/** Chạy đồng hồ giả cho tới khi lời gọi trả lời. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let done = false
  const mark = () => void (done = true)
  promise.then(mark, mark)
  while (!done) {
    await new Promise((resolve) => realTimeout(resolve, 5))
    if (!done) await vi.advanceTimersByTimeAsync(200)
  }
  return promise
}

const create = (models = true) => createMockFeed({ models, storage: createMemoryStorage() })

const candle = (b: Bar) => [
  b.window_start_ms, b.open, b.high, b.low, b.close, b.quote_volume, b.trade_count, b.taker_buy_quote_volume,
]

const gaps = (bars: Bar[]) =>
  bars.filter((bar, i) => i > 0 && bar.window_start_ms - bars[i - 1].window_start_ms !== MINUTE_MS).length

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  vi.stubGlobal('navigator', { onLine: true })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('dữ liệu cố định', { timeout: 20_000 }, () => {
  test('hai nguồn tạo ở hai giờ của cùng một ngày cho cùng nến ở các phút chung', async () => {
    const early = create()
    const symbols = ['BTCUSDT', 'PEPEUSDT']
    const first: Bar[][] = []
    for (const symbol of symbols) {
      const recent = await settle(early.getBars(symbol, '1m', { limit: 500 }))
      const old = await settle(early.getBars(symbol, '1m', { before: NOW - 20 * DAY_MS, limit: 100 }))
      first.push([...old, ...recent.filter((bar) => bar.closed)])
    }

    vi.setSystemTime(NOW + 3 * 60 * MINUTE_MS)
    const late = create()
    for (const [i, symbol] of symbols.entries()) {
      const recent = await settle(late.getBars(symbol, '1m', { limit: 800 }))
      const old = await settle(late.getBars(symbol, '1m', { before: NOW - 20 * DAY_MS, limit: 100 }))
      const byMinute = new Map([...old, ...recent].map((bar) => [bar.window_start_ms, bar]))
      expect(first[i].length).toBeGreaterThan(400)
      expect(first[i].map((bar) => candle(byMinute.get(bar.window_start_ms)!))).toEqual(first[i].map(candle))
    }
  })

  test('lùi được 30 ngày, nến liền phút', async () => {
    const feed = create()
    const bars = await settle(feed.getBars('ETHUSDT', '1m', { limit: 30 * 1440 }))
    expect(bars).toHaveLength(30 * 1440)
    expect(gaps(bars)).toBe(0)
    expect(bars[0].window_start_ms).toBeLessThanOrEqual(NOW - 30 * DAY_MS + MINUTE_MS)
    expect(await settle(feed.getBars('ETHUSDT', '1h', { limit: 720 }))).toHaveLength(720)
  })

  test('nến cũ có cùng bảng chỉ số như đường trực tiếp', async () => {
    const feed = create()
    for (const before of [NOW - 20 * DAY_MS, NOW - 2 * DAY_MS + 30 * MINUTE_MS]) {
      const bars = await settle(feed.getBars('BTCUSDT', '1m', { before, limit: 120 }))
      expect(gaps(bars)).toBe(0)
      expect(bars).toHaveLength(120)
      for (let i = 60; i < bars.length; i++) {
        const expected = withMetrics(bars[i], bars.slice(i - 60, i))
        expect(bars[i].volume_z).toBeCloseTo(expected.volume_z!, 6)
        expect(bars[i].return_z).toBeCloseTo(expected.return_z!, 6)
        expect(bars[i].volume_ratio).toBeCloseTo(expected.volume_ratio!, 6)
      }
    }
  })

  test('cảnh báo giống nhau giữa hai nguồn, mã không trùng, cá voi cách nhau ít nhất 5 phút', () => {
    const alerts = create().getSnapshot().alerts
    const ids = alerts.map((a) => a.alert_id)
    expect(new Set(create().getSnapshot().alerts.map((a) => a.alert_id))).toEqual(new Set(ids))
    expect(new Set(ids).size).toBe(ids.length)

    const whales = alerts.filter((a) => a.alert_type === 'WHALE')
    expect(whales.length).toBeGreaterThan(0)
    for (const symbol of new Set(whales.map((a) => a.symbol))) {
      const times = whales.filter((a) => a.symbol === symbol).map((a) => a.event_time_ms).sort((a, b) => a - b)
      for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(5 * MINUTE_MS)
    }
  })
})

describe('mô hình', { timeout: 20_000 }, () => {
  function expectScored(bar: Bar) {
    for (const field of MODEL_FIELDS) expect(bar[field], field).toEqual(expect.any(Number))
    expect(bar.volume_vs_forecast).toBeCloseTo(bar.quote_volume / bar.volume_forecast!)
    expect(bar.volume_forecast_low!).toBeLessThan(bar.volume_forecast!)
    expect(bar.volume_forecast_high!).toBeGreaterThan(bar.volume_forecast!)
    for (const score of [bar.anomaly_score!, bar.up_prob_15m!]) {
      expect(score).toBeGreaterThanOrEqual(0)
      expect(score).toBeLessThanOrEqual(1)
    }
    expect(bar.price_forecast_15m_rmse!).toBeGreaterThan(0)
  }

  test('mọi nến đã đóng của 16 cặp, cả nến cũ, đều có kết quả mô hình', async () => {
    const feed = create()
    const market = await settle(feed.getMarket(120))
    expect(Object.keys(market)).toHaveLength(16)
    for (const bars of Object.values(market)) bars.forEach(expectScored)
    const old = await settle(feed.getBars('BTCUSDT', '1m', { before: NOW - 20 * DAY_MS, limit: 60 }))
    expect(old).toHaveLength(60)
    old.forEach(expectScored)
  })

  test('đủ năm mô hình kèm chỉ số đánh giá; M4b chưa hơn cách đoán đơn giản', async () => {
    const models = await settle(create().getModels())
    const byId = Object.fromEntries(models.map((model) => [model.id, model]))
    expect(models.map((model) => model.id).sort()).toEqual(
      ['m1_anomaly', 'm2_up_15m', 'm3_clusters', 'm4a_volume', 'm4b_price'],
    )
    const metrics = {
      m1_anomaly: ['auc'],
      m2_up_15m: ['accuracy', 'auc'],
      m3_clusters: ['silhouette'],
      m4a_volume: ['rmse'],
      m4b_price: ['rmse'],
    }
    for (const [id, names] of Object.entries(metrics)) {
      expect(Object.keys(byId[id].metrics).sort()).toEqual(names)
      expect(byId[id].version).toBeTruthy()
      expect(byId[id].trained_at_ms).toBeLessThanOrEqual(NOW)
    }
    for (const id of ['m1_anomaly', 'm2_up_15m', 'm3_clusters']) expect(byId[id].baseline_rmse).toBeNull()
    expect(byId.m4a_volume.baseline_rmse).toEqual(expect.any(Number))
    expect(byId.m4b_price.metrics.rmse!).toBeGreaterThanOrEqual(byId.m4b_price.baseline_rmse!)
  })

  test('16 cặp chia vào ba cụm', async () => {
    const feed = create()
    const clusters = await settle(feed.getClusters())
    expect(clusters.map((c) => c.symbol).sort()).toEqual(feed.symbols().map((s) => s.symbol).sort())
    expect(new Set(clusters.map((c) => c.cluster))).toEqual(new Set(['stable', 'medium', 'volatile']))
    for (const c of clusters)
      for (const value of [c.return_std_pct, c.avg_quote_volume, c.spikes_per_day]) expect(value).toEqual(expect.any(Number))
  })

  test('AT-09: chưa có mô hình thì không có số nào và không có cảnh báo của mô hình', async () => {
    const feed = create(false)
    expect(await settle(feed.getModels())).toEqual([])
    expect(await settle(feed.getClusters())).toEqual([])
    const market = await settle(feed.getMarket(2880))
    const old = await settle(feed.getBars('BTCUSDT', '1m', { before: NOW - 20 * DAY_MS, limit: 60 }))
    expect(old).toHaveLength(60)
    for (const bar of [...old, ...Object.values(market).flat()])
      for (const field of MODEL_FIELDS) expect(bar[field]).toBeNull()
    expect(feed.getSnapshot().alerts.filter((a) => a.alert_type === 'ML_PUMP_DUMP')).toEqual([])
  })
})

describe('cảnh báo của mô hình M1', () => {
  test('phát từ điểm 0,8, mức cao từ 0,95, hướng hai chiều', () => {
    expect(evaluate(makeBar({ anomaly_score: 0.79 }), new Map())).toEqual([])
    const [medium] = evaluate(makeBar({ anomaly_score: 0.8, taker_buy_ratio: 0.9 }), new Map())
    expect(medium).toMatchObject({
      alert_type: 'ML_PUMP_DUMP',
      alert_id: `ML_PUMP_DUMP|BTCUSDT|${T0}`,
      severity: 'medium',
      direction: 'mixed',
    })
    expect(medium.metrics.anomaly_score).toBe(0.8)
    expect(evaluate(makeBar({ anomaly_score: 0.95 }), new Map())[0].severity).toBe('high')
  })

  test('có cooldown 5 phút', () => {
    const last = new Map<string, number>()
    const at = (minute: number) =>
      evaluate(makeBar({ anomaly_score: 0.9, window_start_ms: T0 + minute * MINUTE_MS }), last).length
    expect([at(0), at(2), at(5)]).toEqual([1, 0, 1])
  })
})
