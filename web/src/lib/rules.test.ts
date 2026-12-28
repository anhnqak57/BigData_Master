import { describe, expect, test } from 'vitest'
import { CLUSTER_VI } from './format'
import {
  DEFAULT_COOLDOWN_MINUTES, describeConditions, describeScope, MAX_ENABLED_RULES, MIN_COOLDOWN_MINUTES, newDraft,
  parseDecimal, RULE_METRICS, RULE_TEMPLATES, validateDraft,
} from './rules'
import type { RuleDraft } from './types'

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
const template = (id: string) => RULE_TEMPLATES.find((t) => t.id === id)!

const valid: RuleDraft = {
  name: 'Quy tắc thử',
  join: 'and',
  conditions: [{ metric: 'volume_z', op: '>=', value: 3 }],
  scope: { type: 'symbols', symbols: ['BTCUSDT'] },
  cooldown_minutes: 5,
}

describe('hằng số, chỉ số và mẫu', () => {
  test('giới hạn theo đặc tả 5.2', () => {
    expect([MAX_ENABLED_RULES, MIN_COOLDOWN_MINUTES, DEFAULT_COOLDOWN_MINUTES]).toEqual([10, 1, 5])
  })

  test('đủ 13 chỉ số, mỗi chỉ số có gợi ý', () => {
    expect(RULE_METRICS.map((m) => m.metric).sort()).toEqual(
      [
        'quote_volume', 'volume_z', 'volume_ratio', 'taker_buy_ratio', 'trade_count_ratio', 'avg_trade_size_ratio',
        'return_pct', 'return_z', 'anomaly_score', 'up_prob_15m', 'volume_forecast', 'volume_vs_forecast',
        'price_forecast_15m',
      ].sort(),
    )
    for (const { hint } of RULE_METRICS) expect(hint.trim()).not.toBe('')
  })

  test('ba quy tắc mẫu', () => {
    expect(RULE_TEMPLATES.map((t) => t.id).sort()).toEqual(['crowd_sell', 'default', 'large_buy'])
    expect(template('large_buy').name).toBe('Chỉ lệnh mua lớn')
    expect(template('crowd_sell').name).toBe('Đám đông bán tháo')
    expect(template('default').conditions).toEqual([{ metric: 'volume_z', op: '>=', value: 3 }])
    expect(template('large_buy').conditions).toEqual([
      { metric: 'volume_z', op: '>=', value: 3 },
      { metric: 'taker_buy_ratio', op: '>=', value: 0.7 },
      { metric: 'avg_trade_size_ratio', op: '>=', value: 2 },
    ])
    expect(template('crowd_sell').conditions).toEqual([
      { metric: 'volume_z', op: '>=', value: 3 },
      { metric: 'trade_count_ratio', op: '>=', value: 2 },
      { metric: 'return_pct', op: '<=', value: -0.5 },
    ])
    for (const t of RULE_TEMPLATES) expect(t.description.trim()).not.toBe('')
  })

  test('bản nháp mới: VÀ, mọi cặp, chờ 5 phút; sửa bản nháp không đổi mẫu', () => {
    const base = { join: 'and', scope: { type: 'symbols', symbols: SYMBOLS }, cooldown_minutes: 5 }
    expect(newDraft(SYMBOLS)).toMatchObject(base)
    for (const t of RULE_TEMPLATES) expect(newDraft(SYMBOLS, t)).toMatchObject({ ...base, conditions: t.conditions })
    const draft = newDraft(SYMBOLS, template('default'))
    draft.conditions[0].value = 99
    expect(template('default').conditions[0].value).toBe(3)
  })
})

describe('mô tả', () => {
  test('điều kiện nối bằng VÀ hoặc HOẶC, số kiểu Việt Nam', () => {
    const conditions = template('large_buy').conditions.slice(0, 2)
    expect(describeConditions({ join: 'and', conditions })).toBe('volume_z ≥ 3 VÀ taker_buy_ratio ≥ 0,7')
    expect(describeConditions({ join: 'or', conditions })).toBe('volume_z ≥ 3 HOẶC taker_buy_ratio ≥ 0,7')
    expect(describeConditions({ join: 'and', conditions: [{ metric: 'return_pct', op: '<=', value: -0.5 }] })).toMatch(
      /^return_pct ≤ [-−]0,5$/,
    )
  })

  test('phạm vi nêu tên cụm và phân biệt một cặp với mọi cặp', () => {
    expect(describeScope({ type: 'cluster', cluster: 'volatile' }, 3).toLowerCase()).toContain(
      CLUSTER_VI.volatile.toLowerCase(),
    )
    const all = describeScope({ type: 'symbols', symbols: SYMBOLS }, 3)
    const one = describeScope({ type: 'symbols', symbols: ['BTCUSDT'] }, 3)
    expect(all).not.toBe('')
    expect(one).not.toBe(all)
  })
})

describe('parseDecimal', () => {
  test.each([['0,7', 0.7], ['0.7', 0.7], ['-0,5', -0.5], ['500000', 500_000], ['3', 3]])('%s là %d', (text, value) => {
    expect(parseDecimal(text)).toBe(value)
  })

  // "500.000" có thể là năm trăm nghìn hoặc 500, nên không đoán.
  test.each(['', '   ', '1.000,5', '500.000', 'abc', '1,2,3'])('%j không đọc được', (text) => {
    expect(parseDecimal(text)).toBeNull()
  })
})

describe('validateDraft', () => {
  test('bản hợp lệ', () => {
    expect(validateDraft(valid)).toBeNull()
    expect(validateDraft({ ...valid, name: ` ${'a'.repeat(60)} ` })).toBeNull()
    expect(validateDraft({ ...valid, cooldown_minutes: 1 })).toBeNull()
    expect(validateDraft({ ...valid, scope: { type: 'cluster', cluster: 'stable' } })).toBeNull()
  })

  test.each<[string, Partial<RuleDraft>]>([
    ['tên trống', { name: '' }],
    ['tên toàn khoảng trắng', { name: '   ' }],
    ['tên 61 ký tự', { name: 'a'.repeat(61) }],
    ['không có điều kiện', { conditions: [] }],
    ['ngưỡng NaN', { conditions: [{ metric: 'volume_z', op: '>=', value: NaN }] }],
    ['ngưỡng vô cực', { conditions: [{ metric: 'volume_z', op: '>=', value: Infinity }] }],
    ['không có cặp', { scope: { type: 'symbols', symbols: [] } }],
    ['chờ 0 phút', { cooldown_minutes: 0 }],
    ['chờ 1,5 phút', { cooldown_minutes: 1.5 }],
    ['chờ không phải số', { cooldown_minutes: NaN }],
  ])('%s bị từ chối bằng một câu', (_, patch) => {
    expect(validateDraft({ ...valid, ...patch })).toEqual(expect.stringMatching(/\S/))
  })
})
