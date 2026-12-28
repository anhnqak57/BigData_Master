// Test hồi quy cho các lỗi QA lượt 1 của nguồn giả lập.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryStorage } from '@/test/memoryStorage'
import { createMockFeed } from './feed'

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

const create = () => createMockFeed({ models: true, storage: createMemoryStorage() })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function clustersAt(ms: number): Promise<Record<string, string>> {
  // Bỏ đồng hồ của nguồn tạo trước, nếu không nó sẽ tải bù hàng giờ.
  vi.clearAllTimers()
  vi.setSystemTime(ms)
  const clusters = await settle(create().getClusters())
  return Object.fromEntries(clusters.map((c) => [c.symbol, c.cluster]))
}

describe('QA1-2: cụm coin chạy theo ngày', { timeout: 60_000 }, () => {
  test.each([19, 20, 23])('ngày %i/12/2026: tải lúc 17:00 và 23:00 UTC cho cùng cụm', async (day) => {
    const early = await clustersAt(Date.UTC(2026, 11, day, 17))
    const late = await clustersAt(Date.UTC(2026, 11, day, 23))
    expect(Object.keys(early)).toHaveLength(16)
    expect(late).toEqual(early)
  })
})

describe('M4a trong danh sách mô hình', { timeout: 20_000 }, () => {
  test('RMSE tính trên log khối lượng, không phải USDT', async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 26, 12))
    const models = await settle(create().getModels())
    const m4a = models.find((model) => model.id === 'm4a_volume')!
    for (const rmse of [m4a.metrics.rmse, m4a.baseline_rmse]) {
      expect(rmse).toBeGreaterThan(0)
      expect(rmse).toBeLessThan(5)
    }
  })
})
