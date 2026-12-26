import { describe, expect, test } from 'vitest'
import { MINUTE_MS, type Alert, type Period } from '@/lib/types'
import { T0 } from '@/test/bars'
import { alertMarkers } from './markers'

// Phút thứ 37 của giờ, để bốn khung gộp ra bốn mốc khác nhau.
const AT = T0 + 37 * MINUTE_MS

function spike(patch: Partial<Alert> = {}): Alert {
  return {
    alert_id: `VOLUME_SPIKE|BTCUSDT|${AT}`,
    alert_type: 'VOLUME_SPIKE',
    symbol: 'BTCUSDT',
    event_time_ms: AT,
    severity: 'medium',
    direction: 'buy',
    kind: 'large_orders',
    metrics: { volume_z: 6.2 },
    ...patch,
  }
}

const candle = (timestamp: number, high = 105) => new Map([[timestamp, { high, low: 95 }]])

describe('alertMarkers cho đột biến khối lượng', () => {
  test.each<[Period, number]>([
    ['1m', 37],
    ['5m', 35],
    ['15m', 30],
    ['1h', 0],
  ])('khung %s đặt điểm ở đỉnh của nến chứa sự kiện', (period, minute) => {
    const timestamp = T0 + minute * MINUTE_MS
    const markers = alertMarkers([spike()], candle(timestamp), period)
    expect(markers).toHaveLength(1)
    expect(markers[0]).toMatchObject({ alert_type: 'VOLUME_SPIKE', timestamp, value: 105, text: 'z = 6,2' })
  })

  test('màu theo mức độ, không theo hướng', () => {
    const color = (patch: Partial<Alert>) => alertMarkers([spike(patch)], candle(AT), '1m')[0].color.toLowerCase()
    expect(color({ severity: 'high' })).toBe('#f87171')
    expect(color({ severity: 'medium' })).toBe('#fbbf24')
    expect(color({ severity: 'high', direction: 'sell' })).toBe('#f87171')
  })

  test('cảnh báo chưa có nến được tải thì không có điểm', () => {
    const later = spike({ alert_id: 'later', event_time_ms: AT + MINUTE_MS })
    const markers = alertMarkers([spike(), later], candle(AT), '1m')
    expect(markers.map((marker) => marker.timestamp)).toEqual([AT])
  })

  test('biến động giá không được đánh dấu', () => {
    expect(alertMarkers([spike({ alert_type: 'PRICE_SPIKE' })], candle(AT), '1m')).toEqual([])
  })
})
