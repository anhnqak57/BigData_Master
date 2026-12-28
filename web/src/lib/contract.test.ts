import { afterEach, describe, expect, test, vi } from 'vitest'
import { createMemoryStorage } from '@/test/memoryStorage'
import { makeSeries, T0 } from '@/test/bars'
import { CLUSTER_VI, day } from './format'
import { createMockFeed } from './mock/feed'
import { aggregate, withMetrics } from './mock/rule'
import { distribution, forwardReturns, later } from './mock/shared'
import { FeedError, type Bar, type Horizon } from './types'

const NOW = Date.UTC(2026, 11, 26, 12, 0, 30)
const NEW_FIELDS = {
  volume_forecast: null,
  volume_forecast_low: null,
  volume_forecast_high: null,
  volume_vs_forecast: null,
  price_forecast_15m: null,
  price_forecast_15m_rmse: null,
}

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

function start() {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  vi.stubGlobal('navigator', { onLine: true })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('hợp đồng Feed', { timeout: 20_000 }, () => {
  test('nguồn giả lập có đủ mọi hàm của Feed', () => {
    start()
    const feed = createMockFeed({ storage: createMemoryStorage() })
    const methods = [
      'subscribe', 'getSnapshot', 'symbols', 'getBars', 'onBar', 'getMarket', 'getOverview', 'getTicker',
      'getModels', 'getClusters', 'getSpikeStats', 'getSpikeEvents', 'getSimilarSpikes', 'getVolumeBaseline',
      'signUp', 'signIn', 'signOut', 'changePassword', 'getAccount', 'getRules', 'saveRule', 'setRuleEnabled',
      'deleteRule', 'backtestRule', 'getChartSettings', 'saveChartSettings',
    ]
    const missing = methods.filter((name) => typeof (feed as unknown as Record<string, unknown>)[name] !== 'function')
    expect(missing).toEqual([])
  })

  test('khách: snapshot không có phiên và không có cảnh báo riêng, kể cả sau phút mới', async () => {
    start()
    const feed = createMockFeed({ storage: createMemoryStorage() })
    expect(feed.getSnapshot()).toMatchObject({ session: null, my_alerts: [] })
    await vi.advanceTimersByTimeAsync(61_000)
    expect(feed.getSnapshot()).toMatchObject({ session: null, my_alerts: [] })
  })

  test('tổng quan đếm riêng số đột biến khối lượng của hôm nay', async () => {
    start()
    const feed = createMockFeed({ storage: createMemoryStorage() })
    const overview = await settle(feed.getOverview())
    const midnight = new Date(NOW).setHours(0, 0, 0, 0)
    const spikes = feed.getSnapshot().alerts.filter((a) => a.alert_type === 'VOLUME_SPIKE' && a.event_time_ms >= midnight)
    expect(overview.spikes_today).toBe(spikes.length)
  })

  test('không có mô hình: sáu trường dự báo của nến là null, không có phiên bản và cụm', async () => {
    start()
    const feed = createMockFeed({ models: false, storage: createMemoryStorage() })
    for (const period of ['1m', '5m'] as const) {
      const bars = await settle(feed.getBars('BTCUSDT', period, { limit: 30 }))
      for (const bar of bars) expect(bar).toMatchObject({ ...NEW_FIELDS, anomaly_score: null, up_prob_15m: null })
    }
    expect(await settle(feed.getModels())).toEqual([])
    expect(await settle(feed.getClusters())).toEqual([])
  })

  test('mở ứng dụng với ?no-models thì nguồn chạy không có mô hình', async () => {
    start()
    vi.stubGlobal('location', { search: '?no-models' })
    vi.stubGlobal('localStorage', createMemoryStorage())
    vi.resetModules()
    const { feed } = await import('./feed')
    expect(await settle(feed.getModels())).toEqual([])
    const [bar] = await settle(feed.getBars('BTCUSDT', '1m', { before: NOW - 3_600_000, limit: 1 }))
    expect(bar.anomaly_score).toBeNull()
  })

  test('withMetrics và aggregate để sáu trường mới là null', () => {
    const history: Bar[] = makeSeries(30)
    expect(withMetrics(makeSeries(1, { window_start_ms: T0 + 30 * 60_000 })[0], history)).toMatchObject(NEW_FIELDS)
    const filled = makeSeries(5, { volume_forecast: 1, price_forecast_15m: 100, volume_vs_forecast: 2 })
    expect(aggregate(filled, 5)[0]).toMatchObject(NEW_FIELDS)
  })

  test('FeedError giữ mã lỗi và câu hiện cho người dùng', () => {
    const error = new FeedError('rule_limit', 'Tối đa 10 quy tắc.')
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe('rule_limit')
    expect(error.message).toBe('Tối đa 10 quy tắc.')
  })

  test('format có tên cụm và ngày ngắn', () => {
    expect(CLUSTER_VI).toEqual({ stable: 'Ổn định', medium: 'Trung bình', volatile: 'Biến động mạnh' })
    expect(day(new Date(2026, 11, 26, 12).getTime())).toBe('26/12')
  })

  test('later trả lời không đồng bộ và chuyển lỗi thành reject', async () => {
    await expect(later(() => 1)).resolves.toBe(1)
    await expect(later(async () => 2)).resolves.toBe(2)
    await expect(later(() => Promise.reject(new Error('hỏng')))).rejects.toThrow('hỏng')
    await expect(
      later(() => {
        throw new Error('hỏng ngay')
      }),
    ).rejects.toThrow('hỏng ngay')
  })
})

describe('distribution', () => {
  const limits: [Horizon, number][] = [[5, 1], [15, 2], [60, 4]]

  test.each(limits)('sau %i phút: 20 khoảng đều trên ±%i%%, 0 là một mép', (horizon, limit) => {
    const { bins } = distribution(horizon, [0])
    expect(bins).toHaveLength(20)
    expect(bins[0].from_pct).toBeCloseTo(-limit)
    expect(bins[19].to_pct).toBeCloseTo(limit)
    for (const bin of bins) expect(bin.to_pct - bin.from_pct).toBeCloseTo(limit / 10)
    expect(bins[10].from_pct).toBeCloseTo(0)
    // Khoảng nửa mở [from, to): 0 thuộc khoảng bắt đầu từ 0.
    expect(bins[10].count).toBe(1)
    expect(bins[9].count).toBe(0)
  })

  test('giá trị ngoài dải dồn vào khoảng đầu, cuối; null bị bỏ qua; số liệu tính trên giá trị thật', () => {
    const result = distribution(5, [-7, -0.05, 0.55, 9, null])
    expect(result.horizon).toBe(5)
    expect(result.count).toBe(4)
    expect(result.mean_pct).toBeCloseTo((-7 - 0.05 + 0.55 + 9) / 4)
    expect(result.up_ratio).toBeCloseTo(0.5)
    expect(result.bins.map((bin) => bin.count)).toEqual(
      Array.from({ length: 20 }, (_, i) => ([0, 9, 15, 19].includes(i) ? 1 : 0)),
    )
  })

  test('không có giá trị nào: mean và tỷ lệ tăng là null', () => {
    const result = distribution(15, [null, null])
    expect(result).toMatchObject({ horizon: 15, count: 0, mean_pct: null, up_ratio: null })
    expect(result.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(0)
  })
})

describe('forwardReturns', () => {
  const bars: Bar[] = makeSeries(61).map((bar, i) => ({ ...bar, close: 100 + i }))

  test('biến động phần trăm sau 5, 15, 60 phút', () => {
    const result = forwardReturns(bars, 0)
    expect(result[5]).toBeCloseTo(5)
    expect(result[15]).toBeCloseTo(15)
    expect(result[60]).toBeCloseTo(60)
  })

  test('hết dữ liệu thì null', () => {
    expect(forwardReturns(bars, 1)[60]).toBeNull()
    expect(forwardReturns(bars, 55)[5]).toBeCloseTo((160 / 155 - 1) * 100)
    expect(forwardReturns(bars, 56)[5]).toBeNull()
    expect(forwardReturns(bars, 60)).toEqual({ 5: null, 15: null, 60: null })
  })
})
