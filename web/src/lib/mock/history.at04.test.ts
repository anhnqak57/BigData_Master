import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createMemoryStorage } from '@/test/memoryStorage'
import { MINUTE_MS } from '../types'
import { createMockFeed } from './feed'

const NOW = Date.UTC(2026, 11, 26, 12, 0, 30)
const DAY_MS = 1440 * MINUTE_MS
const realTimeout = globalThis.setTimeout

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
  vi.setSystemTime(NOW)
  vi.stubGlobal('navigator', { onLine: true })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('AT-04: hôm qua và hôm nay, lịch sử đếm đúng bằng số cảnh báo đột biến trên màn trực tiếp', { timeout: 20_000 }, async () => {
  const feed = createMockFeed({ storage: createMemoryStorage() })
  // Ngày theo giờ của trình duyệt, như màn Giám sát.
  const midnight = new Date(NOW).setHours(0, 0, 0, 0)
  const end = feed.getSnapshot().closed_ms + MINUTE_MS
  for (const [from_ms, to_ms] of [[midnight - DAY_MS, midnight], [midnight, end]]) {
    const stats = await settle(feed.getSpikeStats({ from_ms, to_ms }, 0))
    const live = feed
      .getSnapshot()
      .alerts.filter((a) => a.alert_type === 'VOLUME_SPIKE' && a.event_time_ms >= from_ms && a.event_time_ms < to_ms)
    expect(stats.total).toBe(live.length)
  }
})

test('trung bình không quá 10 cảnh báo mỗi cặp mỗi ngày trên 30 ngày (đặc tả 10.1)', { timeout: 20_000 }, async () => {
  const feed = createMockFeed({ storage: createMemoryStorage() })
  const to_ms = feed.getSnapshot().closed_ms + MINUTE_MS
  const stats = await settle(feed.getSpikeStats({ from_ms: to_ms - 30 * DAY_MS, to_ms }, 0))
  expect(stats.data_from_ms).toBeLessThanOrEqual(to_ms - 30 * DAY_MS + MINUTE_MS)
  expect(stats.total).toBeGreaterThan(0)
  expect(stats.total / (feed.symbols().length * 30)).toBeLessThanOrEqual(10)
})
