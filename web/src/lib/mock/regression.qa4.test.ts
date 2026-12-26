// Test hồi quy cho QA4-3 và QA4-4: chạy bù khi có lúc không lưu được hoặc chưa có mô hình.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryStorage, type MockStorage } from '@/test/memoryStorage'
import type { Feed } from '../feed'
import type { RuleAlert, RuleCondition, RuleScope } from '../types'
import { createMockFeed } from './feed'

const realTimeout = globalThis.setTimeout
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const ENABLED_AT = Date.UTC(2026, 11, 26, 1, 0, 30)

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

/** Đóng trang đang mở (nếu có) rồi mở trang mới lúc `ms`. */
function openAt(ms: number, storage: MockStorage, models = true): Feed {
  vi.clearAllTimers()
  vi.setSystemTime(ms)
  return createMockFeed({ storage, models })
}

/** Giữ trang đang mở và đóng từng phút từ phút `from` đến phút `to` kể từ lúc bật quy tắc. */
async function keepOpen(from: number, to: number) {
  for (let minute = from; minute <= to; minute++) {
    vi.setSystemTime(ENABLED_AT + minute * MINUTE_MS)
    await vi.advanceTimersByTimeAsync(1000)
  }
}

/** Đăng ký rồi bật một quy tắc lúc ENABLED_AT; không có `scope` thì áp dụng cho mọi cặp. Trang vẫn đang mở. */
async function setUp(condition: RuleCondition, storage: MockStorage = createMemoryStorage(), scope?: RuleScope) {
  const feed = openAt(ENABLED_AT, storage)
  await settle(feed.signUp('an_trader', 'mat-khau-rat-bi-mat'))
  const rule = await settle(
    feed.saveRule({
      name: 'Quy tắc',
      join: 'and',
      conditions: [condition],
      scope: scope ?? { type: 'symbols', symbols: feed.symbols().map((s) => s.symbol) },
      cooldown_minutes: 5,
    }),
  )
  // Cùng một mốc bật ở mọi lượt chạy, để các lượt so được với nhau.
  vi.setSystemTime(ENABLED_AT)
  await settle(feed.setRuleEnabled(rule.rule_id, true))
  return { feed, storage }
}

// rule_id sinh ngẫu nhiên nên so các lượt chạy theo cặp và phút.
const keys = (alerts: RuleAlert[]) => alerts.map((a) => `${a.symbol}|${new Date(a.event_time_ms).toISOString()}`).sort()
const unique = (list: string[]) => [...new Set(list)]

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('QA4-3: bộ nhớ trình duyệt ghi lỗi một lúc rồi ghi lại được', { timeout: 180_000 }, () => {
  const condition: RuleCondition = { metric: 'volume_z', op: '>=', value: 1.5 }
  const FAIL_FROM = 10
  const FAIL_TO = 39
  const LAST = 60

  /** Giữ trang mở LAST phút, ghi lỗi từ phút `failFrom` đến `failTo`, rồi tải lại ở phút kế tiếp. */
  async function run(failFrom = Infinity, failTo = -Infinity, last = LAST) {
    const memory = createMemoryStorage()
    let full = false
    const storage: MockStorage = {
      getItem: memory.getItem,
      setItem(key, value) {
        if (full) throw new Error('QuotaExceededError')
        memory.setItem(key, value)
      },
    }
    const { feed } = await setUp(condition, storage)
    for (let minute = 1; minute <= last; minute++) {
      full = minute >= failFrom && minute <= failTo
      await keepOpen(minute, minute)
    }
    const open = keys(feed.getSnapshot().my_alerts)
    full = false
    const reopened = keys(openAt(ENABLED_AT + (last + 1) * MINUTE_MS, storage).getSnapshot().my_alerts)
    return { open, reopened }
  }

  /** Các cảnh báo có phút sự kiện nằm trong lúc ghi lỗi. */
  const whileFull = (list: string[]) =>
    list.filter((key) => {
      const minute = Math.ceil((Date.parse(key.split('|')[1]) - ENABLED_AT) / MINUTE_MS) + 1
      return minute >= FAIL_FROM && minute <= FAIL_TO
    })

  beforeEach(() => {
    // Ghi lỗi được báo ra console ở mỗi phút đóng.
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  test('tải lại sau đó vẫn có cảnh báo của những phút không lưu được', async () => {
    const healthy = await run()
    const failed = await run(FAIL_FROM, FAIL_TO)
    expect(whileFull(healthy.reopened).length).toBeGreaterThan(0)
    expect(failed.reopened).toEqual(healthy.reopened)
  })

  test('sau khi ghi lại được, không cảnh báo nào xuất hiện hai lần', async () => {
    const { open, reopened } = await run(FAIL_FROM, FAIL_TO)
    expect(reopened.length).toBeGreaterThan(0)
    expect(open).toEqual(unique(open))
    expect(reopened).toEqual(unique(reopened))
  })

  test('đóng trang khi còn đang ghi lỗi: lần mở sau vẫn đủ', async () => {
    const healthy = await run(Infinity, -Infinity, FAIL_TO)
    const failed = await run(FAIL_FROM, FAIL_TO, FAIL_TO)
    expect(failed.reopened).toEqual(healthy.reopened)
  })
})

describe('QA4-4: một lần mở chưa có mô hình (?no-models) giữa hai lần mở thường', { timeout: 180_000 }, () => {
  const VISIT_AT = ENABLED_AT + 10 * HOUR_MS
  // Lần mở cuối vẫn trong cùng ngày UTC, để cụm coin không đổi giữa các lượt.
  const LAST_AT = VISIT_AT + 10 * MINUTE_MS

  /**
   * Bật quy tắc rồi đóng trang; mở lại lúc LAST_AT. Có `visit` thì trước đó mở một trang như thế ở VISIT_AT
   * và giữ nó mở `stay` phút, để cả các phút đóng khi đang mở cũng được tính tới.
   */
  async function run(condition: RuleCondition, scope?: RuleScope, visit?: { models: boolean; stay: number }) {
    const { storage } = await setUp(condition, createMemoryStorage(), scope)
    let visited: string[] = []
    if (visit) {
      const feed = openAt(VISIT_AT, storage, visit.models)
      await keepOpen(10 * 60 + 1, 10 * 60 + visit.stay)
      visited = keys(feed.getSnapshot().my_alerts)
    }
    return { visited, last: keys(openAt(LAST_AT, storage).getSnapshot().my_alerts) }
  }

  const CASES: [string, RuleCondition, RuleScope | undefined][] = [
    ['quy tắc theo cụm', { metric: 'volume_z', op: '>=', value: 3 }, { type: 'cluster', cluster: 'volatile' }],
    ['quy tắc theo chỉ số của mô hình', { metric: 'anomaly_score', op: '>=', value: 0.8 }, undefined],
  ]

  describe.each(CASES)('%s', (_name, condition, scope) => {
    test.each([
      ['mở rồi đóng ngay', 0],
      ['để mở năm phút', 5],
    ])('%s: cảnh báo riêng như khi không có lần mở đó', async (_how, stay) => {
      const without = await run(condition, scope)
      const withVisit = await run(condition, scope, { models: false, stay })
      expect(without.last.length).toBeGreaterThan(0)
      expect(withVisit.last).toEqual(without.last)
    })
  })

  test('quy tắc không cần mô hình vẫn báo ngay trên trang chưa có mô hình, và không báo lại', async () => {
    const condition: RuleCondition = { metric: 'volume_z', op: '>=', value: 3 }
    const normal = await run(condition, undefined, { models: true, stay: 5 })
    const bare = await run(condition, undefined, { models: false, stay: 5 })
    expect(bare.visited.length).toBeGreaterThan(0)
    expect(bare.visited).toEqual(normal.visited)
    expect(bare.last).toEqual(normal.last)
    expect(bare.last).toEqual(unique(bare.last))
  })
})

describe('QA2-9 vẫn giữ: đóng trang 72 giờ cho cùng cảnh báo như để trang mở', { timeout: 180_000 }, () => {
  test('quy tắc trên mọi cặp', async () => {
    const condition: RuleCondition = { metric: 'volume_z', op: '>=', value: 5 }
    const reopenAt = ENABLED_AT + 72 * HOUR_MS
    const kept = await setUp(condition)
    vi.setSystemTime(reopenAt)
    await vi.advanceTimersByTimeAsync(1000)
    const open = keys(kept.feed.getSnapshot().my_alerts)
    const closed = await setUp(condition)
    const reopened = keys(openAt(reopenAt, closed.storage).getSnapshot().my_alerts)
    expect(open.length).toBeGreaterThan(0)
    // Dưới giới hạn 500, để việc cắt bớt không che mất phần thiếu.
    expect(open.length).toBeLessThan(500)
    expect(reopened).toEqual(open)
  })
})
