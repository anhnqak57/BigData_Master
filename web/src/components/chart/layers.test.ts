// @vitest-environment jsdom
// KLineCharts đọc `window` ngay khi import nên tệp này cần jsdom dù không vẽ component.
import { describe, expect, test } from 'vitest'
import { compactUsdt, num } from '@/lib/format'
import { MINUTE_MS, type Alert, type Period } from '@/lib/types'
import { makeBar, T0 } from '@/test/bars'
import { forecastPoints } from './layers'
import { alertMarkers } from './markers'

const AT = T0 + 7 * MINUTE_MS

describe('forecastPoints', () => {
  const bar = makeBar({ window_start_ms: AT, close: 100.5, price_forecast_15m: 101.25, price_forecast_15m_rmse: 0.25 })

  test('nối giá đóng của nến cuối với giá dự báo 15 phút sau, nón rộng một RMSE mỗi phía', () => {
    expect(forecastPoints(bar)).toEqual({
      from: { timestamp: AT, value: 100.5 },
      to: { timestamp: AT + 15 * MINUTE_MS, value: 101.25 },
      low: 101,
      high: 101.5,
    })
  })

  test.each([
    ['giá dự báo', { price_forecast_15m: null }],
    ['sai số', { price_forecast_15m_rmse: null }],
  ])('thiếu %s thì không vẽ gì', (_field, patch) => {
    expect(forecastPoints({ ...bar, ...patch })).toBeNull()
  })
})

function alert(patch: Partial<Alert>): Alert {
  return {
    alert_id: 'a',
    alert_type: 'ML_PUMP_DUMP',
    symbol: 'BTCUSDT',
    event_time_ms: AT,
    severity: 'medium',
    direction: 'mixed',
    metrics: { anomaly_score: 0.91 },
    ...patch,
  }
}

const whale = (direction: 'buy' | 'sell') =>
  alert({ alert_type: 'WHALE', direction, metrics: { quote_quantity: 1_200_000, vwap: 99.5, threshold: 500_000 } })

const candles = new Map([
  [AT, { high: 105, low: 95 }],
  [T0 + 5 * MINUTE_MS, { high: 106, low: 94 }],
])
const marker = (item: Alert, period: Period = '1m') => alertMarkers([item], candles, period)[0]

/** Kênh đỏ, lục, lam của màu dạng #rrggbb, để không ép một mã màu cụ thể. */
const rgb = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))

describe('alertMarkers cho mô hình và cá voi', () => {
  test('nến bất thường: điểm ở đáy, ghi điểm số, màu tím', () => {
    const found = marker(alert({}))
    expect(found).toMatchObject({ alert_type: 'ML_PUMP_DUMP', timestamp: AT, value: 95, text: `Bất thường ${num(0.91, 2)}` })
    const [r, g, b] = rgb(found.color)
    expect(b).toBeGreaterThan(r)
    expect(r).toBeGreaterThan(g)
  })

  test('cá voi: điểm ở giá khớp trung bình, ghi giá trị lệnh', () => {
    expect(marker(whale('buy'))).toMatchObject({
      alert_type: 'WHALE',
      timestamp: AT,
      value: 99.5,
      text: `Cá voi ${compactUsdt(1_200_000)}`,
    })
  })

  test('cá voi mua màu xanh, bán màu đỏ', () => {
    const [buyR, buyG, buyB] = rgb(marker(whale('buy')).color)
    expect(buyG).toBeGreaterThan(Math.max(buyR, buyB))
    const [sellR, sellG, sellB] = rgb(marker(whale('sell')).color)
    expect(sellR).toBeGreaterThan(Math.max(sellG, sellB))
  })

  test('khung gộp đặt điểm vào nến chứa sự kiện; chưa tải nến thì không có điểm', () => {
    expect(marker(alert({}), '5m')).toMatchObject({ timestamp: T0 + 5 * MINUTE_MS, value: 94 })
    expect(alertMarkers([alert({}), whale('buy')], new Map(), '1m')).toEqual([])
  })
})
