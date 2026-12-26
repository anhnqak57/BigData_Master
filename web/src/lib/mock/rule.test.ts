import { expect, test } from 'vitest'
import { MINUTE_MS, type Bar } from '../types'
import { aggregate, evaluate, withMetrics, type RawBar } from './rule'

const T0 = 1_797_387_000_000

function raw(minute: number, over: Partial<RawBar> = {}): RawBar {
  // Khối lượng dao động nhẹ quanh 100.000 để lịch sử có độ lệch chuẩn khác 0.
  const quote_volume = 100_000 + (minute % 2 === 0 ? 3_000 : -3_000)
  return {
    symbol: 'BTCUSDT',
    window_start_ms: T0 + minute * MINUTE_MS,
    open: 100,
    high: 100.2,
    low: 99.8,
    close: 100 + (minute % 2 === 0 ? 0.02 : -0.02),
    quote_volume,
    trade_count: 200,
    taker_buy_quote_volume: quote_volume * 0.5,
    ...over,
  }
}

function history(count: number): Bar[] {
  const bars: Bar[] = []
  for (let minute = 0; minute < count; minute++) bars.push(withMetrics(raw(minute), bars))
  return bars
}

test('chưa đủ 20 nến lịch sử thì chưa có chỉ số so sánh và chưa phát cảnh báo', () => {
  const bars = history(19)
  const spike = withMetrics(raw(19, { quote_volume: 900_000 }), bars)
  expect(spike.volume_z).toBeNull()
  expect(evaluate(spike, new Map())).toEqual([])
})

test('khối lượng gấp 8 lần do lệnh to, mua chủ động, giá tăng: mức cao, hướng mua, kiểu lệnh lớn', () => {
  const bars = history(60)
  const spike = withMetrics(
    raw(60, { quote_volume: 800_000, taker_buy_quote_volume: 576_000, close: 100.5, trade_count: 220 }),
    bars,
  )
  const [alert] = evaluate(spike, new Map())
  expect(alert).toMatchObject({
    alert_id: `VOLUME_SPIKE|BTCUSDT|${T0 + 60 * MINUTE_MS}`,
    alert_type: 'VOLUME_SPIKE',
    severity: 'high',
    direction: 'buy',
    kind: 'large_orders',
  })
  expect(alert.metrics.volume_ratio).toBeCloseTo(8, 1)
})

test('khối lượng tăng do nhiều lệnh hơn, bán chủ động, giá giảm: hướng bán, kiểu đám đông', () => {
  const bars = history(60)
  const spike = withMetrics(
    raw(60, { quote_volume: 500_000, taker_buy_quote_volume: 150_000, close: 99.5, trade_count: 1_100 }),
    bars,
  )
  expect(evaluate(spike, new Map())[0]).toMatchObject({ direction: 'sell', kind: 'crowd' })
})

test('cooldown 5 phút theo cặp và loại; đánh giá lại cùng nến cho cùng mã cảnh báo', () => {
  const bars = history(60)
  const last = new Map<string, number>()
  const spikeAt = (minute: number) => withMetrics(raw(minute, { quote_volume: 800_000, close: 100.01 }), bars)
  const types = (minute: number) => evaluate(spikeAt(minute), last).map((a) => a.alert_type)

  const first = evaluate(spikeAt(60), last)
  expect(first.map((a) => a.alert_type)).toContain('VOLUME_SPIKE')
  expect(types(62)).not.toContain('VOLUME_SPIKE')
  expect(types(65)).toContain('VOLUME_SPIKE')
  // Xử lý lại phút 65 (AT-02): cùng mã, nơi lưu ghi đè theo mã nên không thành cảnh báo mới.
  expect(evaluate(spikeAt(65), last)[0].alert_id).toBe(`VOLUME_SPIKE|BTCUSDT|${T0 + 65 * MINUTE_MS}`)
  expect(first[0].alert_id).toBe(`VOLUME_SPIKE|BTCUSDT|${T0 + 60 * MINUTE_MS}`)
})

test('nến đang chạy không sinh cảnh báo dù khối lượng đã vượt ngưỡng (AT-03)', () => {
  const running = { ...withMetrics(raw(60, { quote_volume: 800_000 }), history(60)), closed: false }
  expect(evaluate(running, new Map())).toEqual([])
})

test('gộp 5 nến 1 phút thành một nến 5 phút', () => {
  // T0 chia hết cho 5 phút nên phút 0..4 nằm trọn trong một khung.
  expect(T0 % (5 * MINUTE_MS)).toBe(0)
  const bars = history(5).map((bar, i) => ({ ...bar, high: 101 + i, low: 99 - i }))
  const [five, ...rest] = aggregate(bars, 5)
  expect(rest).toEqual([])
  expect(five).toMatchObject({
    window_start_ms: T0,
    open: bars[0].open,
    close: bars[4].close,
    high: 105,
    low: 95,
    trade_count: 1_000,
    closed: true,
    volume_z: null,
  })
  expect(five.quote_volume).toBeCloseTo(bars.reduce((sum, bar) => sum + bar.quote_volume, 0))
  expect(aggregate(bars.slice(0, 4), 5)[0].closed).toBe(false)
})
