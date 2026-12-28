// Test hồi quy cho QA2-1 và QA2-2 của nguồn giả lập.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryStorage } from '@/test/memoryStorage'
import type { RuleAlert, RuleDraft, RuleScope } from '../types'
import { createMockFeed } from './feed'

const realTimeout = globalThis.setTimeout
const HOUR_MS = 3_600_000
const ENABLED_AT = Date.UTC(2026, 11, 26, 2, 0, 30)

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

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const PAIR_RULE = 'Theo cặp'
const CLUSTER_RULE = 'Theo cụm'
type RuleSpec = { name: string; z: number; cooldown: number }

/** Bật các quy tắc, đóng trang `hours` giờ rồi mở lại trên cùng nơi lưu; trả cảnh báo riêng sau khi chạy bù. */
async function reopenAfter(hours: number, specs: RuleSpec[]): Promise<RuleAlert[]> {
  const storage = createMemoryStorage()
  vi.clearAllTimers()
  vi.setSystemTime(ENABLED_AT)
  const first = createMockFeed({ storage })
  await settle(first.signUp('an_trader', 'mat-khau-rat-bi-mat'))
  for (const { name, z, cooldown } of specs) {
    const scope: RuleScope =
      name === CLUSTER_RULE ? { type: 'cluster', cluster: 'stable' } : { type: 'symbols', symbols: first.symbols().map((s) => s.symbol) }
    const draft: RuleDraft = { name, join: 'and', conditions: [{ metric: 'volume_z', op: '>=', value: z }], scope, cooldown_minutes: cooldown }
    const rule = await settle(first.saveRule(draft))
    // Cùng một mốc bật ở mọi lượt chạy, để các lượt so được với nhau.
    vi.setSystemTime(ENABLED_AT)
    await settle(first.setRuleEnabled(rule.rule_id, true))
  }
  // Bỏ đồng hồ của nguồn cũ: trang đã đóng.
  vi.clearAllTimers()
  vi.setSystemTime(ENABLED_AT + hours * HOUR_MS)
  return createMockFeed({ storage }).getSnapshot().my_alerts
}

const times = (alerts: RuleAlert[]) => alerts.map((alert) => alert.event_time_ms)
const newestFirst = (list: number[]) => [...list].sort((a, b) => b - a)

describe('QA2-1: cảnh báo riêng sau khi chạy bù', { timeout: 120_000 }, () => {
  test('một quy tắc theo cặp và một theo cụm: mới nhất đứng đầu', async () => {
    const alerts = await reopenAfter(6, [
      { name: PAIR_RULE, z: 2, cooldown: 5 },
      { name: CLUSTER_RULE, z: 2, cooldown: 5 },
    ])
    expect(new Set(alerts.map((a) => a.rule_name))).toEqual(new Set([PAIR_RULE, CLUSTER_RULE]))
    expect(alerts.length).toBeLessThan(500)
    expect(times(alerts)).toEqual(newestFirst(times(alerts)))
  })

  test('quá 500 cảnh báo trong 24 giờ: giữ 500 cái mới nhất tính chung hai quy tắc', async () => {
    const specs = [
      { name: PAIR_RULE, z: 1.5, cooldown: 5 },
      { name: CLUSTER_RULE, z: 1, cooldown: 1 },
    ]
    // 500 mới nhất của hợp hai quy tắc luôn nằm trong 500 mới nhất của từng quy tắc chạy riêng.
    const alone = [...(await reopenAfter(24, [specs[0]])), ...(await reopenAfter(24, [specs[1]]))]
    expect(alone.length).toBeGreaterThan(500)
    const together = await reopenAfter(24, specs)
    // So thời điểm chứ không so từng cảnh báo: nhiều cặp cùng một phút thì cắt cái nào cũng đúng.
    expect(newestFirst(times(together))).toEqual(newestFirst(times(alone)).slice(0, 500))
  })
})

const rule = {
  rule_id: 'r1',
  name: 'Thiếu last',
  join: 'and',
  conditions: [{ metric: 'volume_z', op: '>=', value: -1000 }],
  scope: { type: 'symbols', symbols: ['BTCUSDT'] },
  cooldown_minutes: 5,
  enabled: true,
  created_ms: 0,
  since_ms: 0,
}

describe('QA2-2: nội dung lưu sai dạng coi như chưa có tài khoản', { timeout: 60_000 }, () => {
  test.each([
    ['phần tử users là null', { users: [null] }],
    ['tài khoản thiếu rules', { session: 'a', users: [{ username: 'abc' }] }],
    [
      'quy tắc thiếu last',
      {
        session: 'abc',
        users: [{ username: 'abc', password: { salt: '00', hash: '00' }, created_ms: 0, rules: [rule], alerts: [], charts: [] }],
      },
    ],
  ])('%s: không ném lỗi và không có phiên', (_name, doc) => {
    vi.setSystemTime(ENABLED_AT)
    const storage = createMemoryStorage()
    storage.setItem('spikelens.mock.v1', JSON.stringify(doc))
    expect(createMockFeed({ storage }).getSnapshot().session).toBeNull()
  })
})
