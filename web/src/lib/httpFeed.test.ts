import { afterEach, expect, it, vi } from 'vitest'
import { createHttpFeed } from './httpFeed'

afterEach(() => vi.unstubAllGlobals())

it('dùng phiên máy chủ và hủy phiên khi đăng xuất', async () => {
  const api = vi.fn().mockResolvedValueOnce(Response.json({ username: 'viewer' })).mockResolvedValueOnce(Response.json(null))
  vi.stubGlobal('fetch', api)
  const feed = createHttpFeed()
  await feed.signIn('viewer', crypto.randomUUID())
  expect(feed.getSnapshot().session?.username).toBe('viewer')
  expect(api.mock.calls[0][0]).toBe('/api/v1/account/login')
  expect(api.mock.calls[0][1].headers['X-Spikelens']).toBe('1')
  await feed.signOut()
  expect(feed.getSnapshot().session).toBeNull()
})

it('không thay dữ liệu lỗi bằng giá giả lập', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ detail: 'Chưa sẵn sàng' }, { status: 503 })))
  await expect(createHttpFeed().getBars('BTCUSDT', '1m')).rejects.toThrow('Chưa sẵn sàng')
})

it('dùng chung sự kiện cho lịch sử và bảng thống kê, lọc hướng trước phân trang', async () => {
  const event = { symbol: 'BTCUSDT', window_start_ms: 60000, kind: 'crowd',
    fwd_return_5m: 1, fwd_return_15m: null, fwd_return_60m: null }
  const api = vi.fn().mockResolvedValue(Response.json([{ ...event, direction: 'buy' },
    { ...event, window_start_ms: 0, direction: 'sell' }]))
  vi.stubGlobal('fetch', api)
  const feed = createHttpFeed()
  const query = { from_ms: 0, to_ms: 120000, direction: 'buy' as const }
  const [stats, page] = await Promise.all([feed.getSpikeStats(query, 420),
    feed.getSpikeEvents(query, { offset: 0, limit: 1 })])
  expect(api).toHaveBeenCalledTimes(1)
  expect(stats.total).toBe(1)
  expect(page.events[0].window_start_ms).toBe(60000)
  expect(stats.returns[0].horizons[1].mean_pct).toBeNull()
})
