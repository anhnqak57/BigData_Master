import { describe, expect, test, vi } from 'vitest'
import { makeSeries, T0 } from '@/test/bars'
import { MINUTE_MS, type Alert, type Bar, type ReturnGroup } from '../types'
import { createHistoryApi } from './history'
import { evaluate } from './rule'
import type { MockContext } from './shared'

// 120 phút cũ, rồi 120 phút trực tiếp bắt đầu tại T0. Phút thứ i đóng ở giá 100 + 0,1·i.
const START = T0 - 120 * MINUTE_MS
const END = T0 + 120 * MINUTE_MS
const at = (i: number) => START + i * MINUTE_MS
const ret = (i: number, h: number) => ((100 + (i + h) / 10) / (100 + i / 10) - 1) * 100
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

const BUY: Partial<Bar> = {
  volume_z: 4, return_pct: 0.5, return_z: 0, taker_buy_ratio: 0.8, avg_trade_size_ratio: 3, trade_count_ratio: 1,
}
const SELL: Partial<Bar> = {
  volume_z: 7, return_pct: -0.5, return_z: 0, taker_buy_ratio: 0.2, avg_trade_size_ratio: 1, trade_count_ratio: 3,
}

function series(symbol: string, spikes: Record<number, Partial<Bar>>): Bar[] {
  return makeSeries(240, { symbol, window_start_ms: START }).map((bar, i) => ({ ...bar, close: 100 + i / 10, ...spikes[i] }))
}

function context() {
  const all: Record<string, Bar[]> = {
    // Phút 12 nằm trong cooldown của phút 10; phút 30 chỉ có biến động giá; phút 200 không nằm trong cảnh báo.
    BTCUSDT: series('BTCUSDT', {
      10: BUY, 12: BUY, 30: { return_z: 5 }, 115: BUY, 130: BUY, 200: { ...BUY, volume_z: 9 }, 230: BUY,
    }),
    ETHUSDT: series('ETHUSDT', { 50: SELL }),
    SOLUSDT: series('SOLUSDT', {}),
  }
  const lastAlertMs = new Map<string, number>()
  const alerts: Alert[] = [
    ...evaluate(all.BTCUSDT[130], lastAlertMs),
    ...evaluate(all.BTCUSDT[230], lastAlertMs),
    { ...evaluate({ ...all.BTCUSDT[140], return_z: 5 }, lastAlertMs)[0] },
  ].sort((a, b) => b.event_time_ms - a.event_time_ms)

  const archive = vi.fn((symbol: string) => all[symbol].slice(0, 120))
  const ctx: MockContext = {
    symbols: () => Object.keys(all).map((symbol) => ({ symbol, price_precision: 2 })),
    closedMs: () => END - MINUTE_MS,
    archiveStartMs: START,
    liveStartMs: T0,
    archive,
    live: (symbol) => all[symbol].slice(120),
    alerts: () => alerts,
    clusters: () => [],
    publish: () => {},
  }
  return { ctx, all, alerts, archive, lastAlertMs }
}

const whole = { from_ms: START, to_ms: END }
const page = { offset: 0, limit: 50 }

describe('sự kiện đột biến', () => {
  test('gồm đột biến khối lượng của phần cũ (đánh giá lại, có cooldown) và phần trực tiếp (đọc cảnh báo), mới nhất đứng đầu', async () => {
    const api = createHistoryApi(context().ctx)
    const result = await api.getSpikeEvents(whole, page)
    expect(result.total).toBe(5)
    expect(result.events.map((e) => [e.symbol, e.window_start_ms])).toEqual([
      ['BTCUSDT', at(230)], ['BTCUSDT', at(130)], ['BTCUSDT', at(115)], ['ETHUSDT', at(50)], ['BTCUSDT', at(10)],
    ])
    expect(result.events[3]).toMatchObject({
      severity: 'high', direction: 'sell', kind: 'crowd', volume_z: 7, quote_volume: 100_000,
    })
    expect(result.events[4]).toMatchObject({ severity: 'medium', direction: 'buy', kind: 'large_orders', volume_z: 4 })
  })

  test('giá sau đó tính xuyên qua ranh giới cũ và trực tiếp, chưa đủ thời gian thì null', async () => {
    const api = createHistoryApi(context().ctx)
    const { events } = await api.getSpikeEvents(whole, page)
    const seam = events.find((e) => e.window_start_ms === at(115))!
    expect(seam.fwd_return_5m).toBeCloseTo(ret(115, 5))
    expect(seam.fwd_return_15m).toBeCloseTo(ret(115, 15))
    expect(seam.fwd_return_60m).toBeCloseTo(ret(115, 60))
    expect(events[0].fwd_return_5m).toBeCloseTo(ret(230, 5))
    expect(events[0].fwd_return_15m).toBeNull()
    expect(events[0].fwd_return_60m).toBeNull()
  })

  test('lọc theo cặp, hướng và khoảng nửa mở; chia trang giữ tổng số', async () => {
    const api = createHistoryApi(context().ctx)
    expect((await api.getSpikeEvents({ ...whole, symbol: 'ETHUSDT' }, page)).total).toBe(1)
    expect((await api.getSpikeEvents({ ...whole, direction: 'sell' }, page)).total).toBe(1)
    expect((await api.getSpikeEvents({ ...whole, direction: 'mixed' }, page)).total).toBe(0)

    const range = await api.getSpikeEvents({ from_ms: at(50), to_ms: at(115) }, page)
    expect(range.events.map((e) => e.window_start_ms)).toEqual([at(50)])

    const second = await api.getSpikeEvents(whole, { offset: 1, limit: 2 })
    expect(second.total).toBe(5)
    expect(second.events.map((e) => e.window_start_ms)).toEqual([at(130), at(115)])
  })

  test('cảnh báo phát thêm sau lần đọc đầu cũng được tính', async () => {
    const { ctx, all, alerts, lastAlertMs } = context()
    const api = createHistoryApi(ctx)
    expect((await api.getSpikeStats(whole, 0)).total).toBe(5)
    alerts.unshift(...evaluate({ ...all.BTCUSDT[238], ...BUY }, lastAlertMs))
    expect((await api.getSpikeStats(whole, 0)).total).toBe(6)
  })
})

describe('thống kê', () => {
  test('tổng, theo cặp và khoảng dữ liệu thật', async () => {
    const stats = await createHistoryApi(context().ctx).getSpikeStats(whole, 0)
    expect(stats.total).toBe(5)
    expect(stats.by_symbol).toEqual([
      { symbol: 'BTCUSDT', count: 4 }, { symbol: 'ETHUSDT', count: 1 }, { symbol: 'SOLUSDT', count: 0 },
    ])
    expect(stats.data_from_ms).toBe(START)
    expect(stats.data_to_ms).toBeGreaterThanOrEqual(END - MINUTE_MS)
    expect(stats.data_to_ms).toBeLessThanOrEqual(END)
  })

  test.each([0, 420])('chia thứ và giờ theo múi giờ lệch %i phút, thứ 0 là thứ Hai', async (offset) => {
    const expected = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
    for (const i of [10, 50, 115, 130, 230]) {
      const local = new Date(at(i) + offset * MINUTE_MS)
      expected[(local.getUTCDay() + 6) % 7][local.getUTCHours()]++
    }
    const stats = await createHistoryApi(context().ctx).getSpikeStats(whole, offset)
    expect(stats.by_weekday_hour).toEqual(expected)
  })

  test('năm nhóm, mỗi nhóm đủ 5, 15, 60 phút', async () => {
    const { returns } = await createHistoryApi(context().ctx).getSpikeStats(whole, 0)
    expect(returns).toHaveLength(5)
    expect(returns.map((g) => g.by)).toEqual(['direction', 'direction', 'direction', 'kind', 'kind'])
    const group = (value: ReturnGroup['value']) => returns.find((g) => g.value === value)!.horizons
    for (const value of ['buy', 'sell', 'mixed', 'large_orders', 'crowd'] as const)
      expect(group(value).map((d) => d.horizon)).toEqual([5, 15, 60])
    expect(group('buy').map((d) => d.count)).toEqual([4, 3, 3])
    expect(group('large_orders').map((d) => d.count)).toEqual([4, 3, 3])
    expect(group('sell').map((d) => d.count)).toEqual([1, 1, 1])
    expect(group('crowd').map((d) => d.count)).toEqual([1, 1, 1])
    expect(group('mixed')[0]).toMatchObject({ count: 0, mean_pct: null })
    expect(group('buy')[0].mean_pct).toBeCloseTo(mean([10, 115, 130, 230].map((i) => ret(i, 5))))
  })

  test('một lượt quét dùng chung cho các lời gọi đồng thời và được giữ lại', async () => {
    const { ctx, archive } = context()
    const api = createHistoryApi(ctx)
    await Promise.all([api.getSpikeStats(whole, 0), api.getSpikeStats(whole, 0)])
    await api.getSpikeStats(whole, 0)
    expect(archive).toHaveBeenCalledTimes(3)
  })

  test('lượt quét hỏng không được giữ lại, lần sau chạy lại', async () => {
    const { ctx, archive } = context()
    archive.mockImplementationOnce(() => {
      throw new Error('mất dữ liệu')
    })
    const api = createHistoryApi(ctx)
    await expect(api.getSpikeStats(whole, 0)).rejects.toThrow('mất dữ liệu')
    await expect(api.getSpikeStats(whole, 0)).resolves.toMatchObject({ total: 5 })
  })
})

describe('đột biến tương tự', () => {
  const target = { symbol: 'BTCUSDT', direction: 'buy', kind: 'large_orders' } as const

  test('chỉ tính các lần cùng cặp, hướng, kiểu xảy ra trước mốc đã cho', async () => {
    const api = createHistoryApi(context().ctx)
    const result = await api.getSimilarSpikes({ ...target, before_ms: at(130) })
    expect(result.map((d) => d.horizon)).toEqual([5, 15, 60])
    expect(result[0].count).toBe(2)
    expect(result[0].mean_pct).toBeCloseTo(mean([ret(10, 5), ret(115, 5)]))

    const none = await api.getSimilarSpikes({ ...target, before_ms: at(10) })
    expect(none[0]).toMatchObject({ count: 0, mean_pct: null })
    expect((await api.getSimilarSpikes({ ...target, kind: 'crowd', before_ms: END }))[0].count).toBe(0)
    expect((await api.getSimilarSpikes({ ...target, symbol: 'ETHUSDT', before_ms: END }))[0].count).toBe(0)
  })

  test('lần cũ hơn 30 ngày so với mốc không được tính', async () => {
    const api = createHistoryApi(context().ctx)
    const result = await api.getSimilarSpikes({ ...target, before_ms: END + 31 * 1440 * MINUTE_MS })
    expect(result[0].count).toBe(0)
  })
})

describe('hồ sơ khối lượng theo giờ', () => {
  test('24 dòng, trung vị và phân vị 95 của khối lượng từng giờ UTC', async () => {
    const { ctx, all } = context()
    // T0 là đầu giờ: giờ đầu tiên của phần cũ gồm phút 0..59.
    all.BTCUSDT.slice(0, 60).forEach((bar, i) => (bar.quote_volume = i < 40 ? 100 : i < 50 ? 200 : 900))
    const rows = await createHistoryApi(ctx).getVolumeBaseline('BTCUSDT')
    expect(rows.map((r) => r.hour_utc)).toEqual(Array.from({ length: 24 }, (_, i) => i))
    const hour = (ms: number) => rows[new Date(ms).getUTCHours()]
    expect(hour(START)).toMatchObject({ median: 100, p95: 900 })
    expect(hour(T0)).toMatchObject({ median: 100_000, p95: 100_000 })
  })
})
