import { describe, expect, test } from 'vitest'
import { makeBar, makeSeries, T0 } from '@/test/bars'
import { MINUTE_MS, type Bar, type RuleDraft, type UserRule } from '../types'
import type { MockContext } from './shared'
import { backtest, evaluateRule, matches, scopeSymbols } from './userRules'

const START = T0 - 120 * MINUTE_MS
const END = T0 + 120 * MINUTE_MS
const ret = (i: number, h: number) => ((100 + (i + h) / 10) / (100 + i / 10) - 1) * 100
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

function context(): MockContext {
  const series = (symbol: string, spikes: number[]): Bar[] =>
    makeSeries(240, { symbol, window_start_ms: START }).map((bar, i) => ({
      ...bar,
      close: 100 + i / 10,
      volume_z: spikes.includes(i) ? 4 : 0.5,
    }))
  const all: Record<string, Bar[]> = {
    // 12 và 121 nằm trong cooldown (121 qua ranh giới cũ và trực tiếp); 15 cách 10 đúng 5 phút.
    BTCUSDT: series('BTCUSDT', [10, 12, 15, 118, 121, 230]),
    ETHUSDT: series('ETHUSDT', [50]),
    SOLUSDT: series('SOLUSDT', []),
  }
  const cluster = (symbol: string, id: 'stable' | 'volatile') => ({
    symbol, cluster: id, return_std_pct: 0.1, avg_quote_volume: 1, spikes_per_day: 1,
  })
  return {
    symbols: () => Object.keys(all).map((symbol) => ({ symbol, price_precision: 2 })),
    closedMs: () => END - MINUTE_MS,
    archiveStartMs: START,
    liveStartMs: T0,
    archive: (symbol) => all[symbol].slice(0, 120),
    live: (symbol) => all[symbol].slice(120),
    alerts: () => [],
    clusters: () => [cluster('BTCUSDT', 'stable'), cluster('ETHUSDT', 'volatile'), cluster('SOLUSDT', 'stable')],
    publish: () => {},
  }
}

const draft: RuleDraft = {
  name: 'Khối lượng đột biến',
  join: 'and',
  conditions: [{ metric: 'volume_z', op: '>=', value: 3 }],
  scope: { type: 'symbols', symbols: ['BTCUSDT'] },
  cooldown_minutes: 5,
}
const rule: UserRule = { ...draft, rule_id: 'r1', enabled: true, created_ms: T0 }

describe('matches', () => {
  const conditions: RuleDraft['conditions'] = [
    { metric: 'volume_z', op: '>=', value: 3 },
    { metric: 'return_pct', op: '<=', value: -0.5 },
  ]

  test('VÀ cần mọi điều kiện, HOẶC cần một; mép ngưỡng được tính', () => {
    const both = makeBar({ volume_z: 3, return_pct: -0.5 })
    const one = makeBar({ volume_z: 3, return_pct: 0.1 })
    const none = makeBar({ volume_z: 2.9, return_pct: -0.4 })
    expect([both, one, none].map((bar) => matches({ join: 'and', conditions }, bar))).toEqual([true, false, false])
    expect([both, one, none].map((bar) => matches({ join: 'or', conditions }, bar))).toEqual([true, true, false])
  })

  test('chỉ số null là không thỏa, kể cả với phép ≤', () => {
    const bar = makeBar({ volume_z: null, return_pct: -1 })
    expect(matches({ join: 'and', conditions }, bar)).toBe(false)
    expect(matches({ join: 'or', conditions }, bar)).toBe(true)
    expect(matches({ join: 'and', conditions: [{ metric: 'anomaly_score', op: '<=', value: 1 }] }, bar)).toBe(false)
  })

  test('không có điều kiện hoặc nến đang chạy thì không bao giờ khớp', () => {
    const bar = makeBar({ volume_z: 9 })
    expect(matches({ join: 'and', conditions: [] }, bar)).toBe(false)
    expect(matches({ join: 'or', conditions: [] }, bar)).toBe(false)
    expect(matches(draft, { ...bar, closed: false })).toBe(false)
  })
})

describe('scopeSymbols', () => {
  test('danh sách cặp hoặc mọi cặp của cụm', () => {
    expect(scopeSymbols({ type: 'symbols', symbols: ['ETHUSDT'] }, context())).toEqual(['ETHUSDT'])
    expect(scopeSymbols({ type: 'cluster', cluster: 'stable' }, context()).sort()).toEqual(['BTCUSDT', 'SOLUSDT'])
    expect(scopeSymbols({ type: 'cluster', cluster: 'medium' }, context())).toEqual([])
  })
})

describe('evaluateRule', () => {
  const bar = makeBar({ volume_z: 4 })

  test('nến khớp cho bản ghi cảnh báo mang tên quy tắc và chỉ số của điều kiện', () => {
    const alert = evaluateRule(rule, bar, undefined)
    expect(alert).toMatchObject({
      alert_id: `RULE|r1|BTCUSDT|${T0}`,
      rule_id: 'r1',
      rule_name: 'Khối lượng đột biến',
      symbol: 'BTCUSDT',
      event_time_ms: T0,
      metrics: { volume_z: 4 },
    })
    expect(evaluateRule(rule, makeBar({ volume_z: 1 }), undefined)).toBeNull()
  })

  test('AT-07: cooldown theo thời điểm sự kiện, đúng 5 phút sau thì báo lại', () => {
    const after = (minutes: number) =>
      evaluateRule(rule, { ...bar, window_start_ms: T0 + minutes * MINUTE_MS }, T0) !== null
    expect([after(1), after(4), after(5), after(0), after(-10)]).toEqual([false, false, true, false, false])
  })
})

describe('AT-06: chạy thử', () => {
  test('đếm số lần báo qua phần cũ và trực tiếp, kèm phân phối 5, 15, 60 phút', async () => {
    const result = await backtest(draft, context())
    expect(result.alerts).toBe(4)
    expect(result.from_ms).toBe(START)
    expect(result.to_ms).toBeGreaterThanOrEqual(END - MINUTE_MS)
    expect(result.to_ms).toBeLessThanOrEqual(END)
    expect(result.returns.map((d) => [d.horizon, d.count])).toEqual([[5, 4], [15, 3], [60, 3]])
    expect(result.returns[0].mean_pct).toBeCloseTo(mean([10, 15, 118, 230].map((i) => ret(i, 5))))
    expect(result.returns[0].up_ratio).toBe(1)
  })

  test('phạm vi nhiều cặp và theo cụm', async () => {
    const all = { type: 'symbols' as const, symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] }
    expect((await backtest({ ...draft, scope: all }, context())).alerts).toBe(5)
    expect((await backtest({ ...draft, scope: { type: 'cluster', cluster: 'volatile' } }, context())).alerts).toBe(1)
  })

  test('không khớp lần nào', async () => {
    const result = await backtest({ ...draft, conditions: [{ metric: 'volume_z', op: '>=', value: 100 }] }, context())
    expect(result.alerts).toBe(0)
    expect(result.returns.map((d) => d.count)).toEqual([0, 0, 0])
  })
})
