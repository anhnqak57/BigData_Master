// QA1-5: giá nhỏ (PEPEUSDT, SHIBUSDT dùng 10 chữ số thập phân) không được bị làm tròn mất chữ số.
import { describe, expect, it } from 'vitest'
import { describeConditions } from './rules'
import type { RuleMetric } from './types'

const describeValue = (value: number, metric: RuleMetric = 'price_forecast_15m') =>
  describeConditions({ join: 'and', conditions: [{ metric, op: '>=', value }] })

describe('describeConditions: ngưỡng giá nhỏ', () => {
  it('hai ngưỡng cách nhau dưới 1% hiện thành hai chữ khác nhau, đủ chữ số', () => {
    expect(describeValue(0.0000011251)).toBe('price_forecast_15m ≥ 0,0000011251')
    expect(describeValue(0.0000011349)).toBe('price_forecast_15m ≥ 0,0000011349')
  })

  it.each<[number, string]>([
    [3, '3'],
    [0.7, '0,7'],
    [-0.5, '-0,5'],
    [2.25, '2,25'],
    [500000, '500.000'],
    [65000.5, '65.000,5'],
  ])('giá trị thường %s vẫn hiện là %s', (value, shown) => {
    expect(describeValue(value, 'volume_z')).toBe(`volume_z ≥ ${shown}`)
  })
})
