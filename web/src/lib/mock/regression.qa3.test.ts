// Test hồi quy cho QA3-1: quy tắc theo cụm không được sinh cảnh báo lùi khi cụm đổi lúc nửa đêm UTC.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryStorage } from '@/test/memoryStorage'
import type { Feed } from '../feed'
import type { RuleAlert, RuleScope } from '../types'
import { createMockFeed } from './feed'

const realTimeout = globalThis.setTimeout

// Lúc 00:00 UTC ngày 21/12/2026, ADAUSDT chuyển vào cụm "medium".
const ENABLED_AT = Date.UTC(2026, 11, 20, 9, 0, 30)
const BEFORE_MIDNIGHT = Date.UTC(2026, 11, 20, 23, 50, 30)
const AFTER_MIDNIGHT = Date.UTC(2026, 11, 21, 0, 10, 30)
const JOINED = 'ADAUSDT'
// Thuộc cụm "medium" ở cả hai ngày.
const STAYED = 'AVAXUSDT'
const CLUSTER: RuleScope = { type: 'cluster', cluster: 'medium' }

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

async function enableRule(feed: Feed, name: string, scope: RuleScope): Promise<void> {
  const rule = await settle(
    feed.saveRule({ name, join: 'and', conditions: [{ metric: 'volume_z', op: '>=', value: 3 }], scope, cooldown_minutes: 5 }),
  )
  await settle(feed.setRuleEnabled(rule.rule_id, true))
}

/** Tài khoản mới có một quy tắc theo cụm, bật lúc 09:00 UTC ngày 20/12. */
async function setUp() {
  const storage = createMemoryStorage()
  vi.setSystemTime(ENABLED_AT)
  const feed = createMockFeed({ storage })
  await settle(feed.signUp('an_trader', 'mat-khau-rat-bi-mat'))
  await enableRule(feed, 'Theo cụm', CLUSTER)
  return { storage, feed }
}

/** Đóng trang đang mở rồi mở trang mới lúc `ms` trên cùng nơi lưu. */
function openAt(ms: number, storage: ReturnType<typeof createMemoryStorage>): Feed {
  // Bỏ đồng hồ của nguồn cũ, nếu không nó vẫn chạy như một tab còn mở.
  vi.clearAllTimers()
  vi.setSystemTime(ms)
  return createMockFeed({ storage })
}

/** Giữ trang mở tới lúc `ms`. */
async function runUntil(ms: number): Promise<void> {
  vi.setSystemTime(ms)
  await vi.advanceTimersByTimeAsync(1000)
}

/** Cặp và phút; `alert_id` chứa mã quy tắc ngẫu nhiên nên không so được giữa hai tài khoản. */
const keys = (alerts: RuleAlert[]) => alerts.map((a) => `${a.symbol} ${new Date(a.event_time_ms).toISOString()}`).sort()

describe('QA3-1: quy tắc theo cụm qua nửa đêm UTC', { timeout: 120_000 }, () => {
  test('mở trang sau nửa đêm không sinh cảnh báo cho phút đã qua mà trước đó không có', async () => {
    const { storage } = await setUp()
    const before = openAt(BEFORE_MIDNIGHT, storage).getSnapshot().my_alerts
    const after = openAt(AFTER_MIDNIGHT, storage).getSnapshot().my_alerts
    expect(before.length).toBeGreaterThan(0)

    const known = new Set(keys(before))
    expect(keys(after.filter((a) => a.event_time_ms < BEFORE_MIDNIGHT)).filter((key) => !known.has(key))).toEqual([])
  })

  test('cặp vẫn thuộc cụm được chạy bù đủ cảnh báo của những giờ đóng trang', async () => {
    const reopenAt = Date.UTC(2026, 11, 20, 21, 0, 30)

    const open = await setUp()
    for (let ms = ENABLED_AT; ms < reopenAt; ) await runUntil((ms = Math.min(reopenAt, ms + 3_600_000)))
    const uninterrupted = open.feed.getSnapshot().my_alerts

    const closed = await setUp()
    const reopened = openAt(reopenAt, closed.storage).getSnapshot().my_alerts

    expect(uninterrupted.length).toBeGreaterThan(0)
    expect(keys(reopened)).toEqual(keys(uninterrupted))
  })

  test('cặp vừa vào cụm vẫn được cảnh báo cho các phút sau khi vào', async () => {
    const { storage } = await setUp()
    const feed = openAt(AFTER_MIDNIGHT, storage)
    // Quy tắc theo đúng cặp đó làm chuẩn: nến của nó khớp ở những phút nào.
    await enableRule(feed, 'Theo cặp', { type: 'symbols', symbols: [JOINED] })
    await runUntil(Date.UTC(2026, 11, 21, 23, 0, 30))

    // Bỏ vài phút đầu để cooldown còn lại từ trước đó không làm hai quy tắc lệch nhau.
    const from = AFTER_MIDNIGHT + 10 * 60_000
    const times = (name: string) =>
      feed
        .getSnapshot()
        .my_alerts.filter((a) => a.rule_name === name && a.symbol === JOINED && a.event_time_ms >= from)
        .map((a) => a.event_time_ms)
    expect(times('Theo cặp').length).toBeGreaterThan(0)
    expect(times('Theo cụm')).toEqual(times('Theo cặp'))
  })

  test('cặp ở lại trong cụm được chạy bù cả những giờ trước nửa đêm', async () => {
    const closedAt = Date.UTC(2026, 11, 20, 20, 0, 30)
    const midnight = Date.UTC(2026, 11, 21)
    const lastEvening = (feed: Feed) =>
      keys(
        feed
          .getSnapshot()
          .my_alerts.filter((a) => a.symbol === STAYED && a.event_time_ms >= closedAt && a.event_time_ms < midnight),
      )

    const open = await setUp()
    for (let ms = ENABLED_AT; ms < AFTER_MIDNIGHT; ) await runUntil((ms = Math.min(AFTER_MIDNIGHT, ms + 3_600_000)))
    const uninterrupted = lastEvening(open.feed)

    const closed = await setUp()
    // Trang còn mở tới 20:00 rồi mới đóng.
    openAt(closedAt, closed.storage)
    const reopened = lastEvening(openAt(AFTER_MIDNIGHT, closed.storage))

    expect(uninterrupted.length).toBeGreaterThan(0)
    expect(reopened).toEqual(uninterrupted)
  })
})
