// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { day, DIRECTION_VI, KIND_VI, num, SEVERITY_VI, time } from '@/lib/format'
import { MINUTE_MS, type SpikeEvent, type SpikeStats } from '@/lib/types'
import { History } from '@/pages/History'
import { T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))
vi.mock('@/components/chart/KChart', () => ({ KChart: () => null }))

const DAY_MS = 86_400_000
const NOW = T0 + 30 * MINUTE_MS
const OFFSET = -new Date(NOW).getTimezoneOffset()

const stats = (patch: Partial<SpikeStats> = {}): SpikeStats => {
  const by_weekday_hour = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
  by_weekday_hour[0][13] = 4
  by_weekday_hour[1][0] = 2
  return {
    total: 1248,
    by_weekday_hour,
    by_symbol: [
      { symbol: 'SOLUSDT', count: 812 },
      { symbol: 'BTCUSDT', count: 400 },
      { symbol: 'ETHUSDT', count: 36 },
    ],
    returns: [],
    data_from_ms: NOW - 31 * DAY_MS,
    data_to_ms: NOW,
    ...patch,
  }
}

const event = (patch: Partial<SpikeEvent> = {}): SpikeEvent => ({
  symbol: 'BTCUSDT',
  window_start_ms: T0 - 90 * MINUTE_MS,
  severity: 'high',
  direction: 'buy',
  kind: 'large_orders',
  volume_z: 6.4,
  quote_volume: 1_500_000,
  fwd_return_5m: 0.5,
  fwd_return_15m: -1.5,
  fwd_return_60m: null,
  ...patch,
})

const text = () => document.body.textContent ?? ''
const statsQuery = () => feed.getSpikeStats.mock.lastCall![0]
const eventsCall = () => feed.getSpikeEvents.mock.lastCall!
const combo = (name: string) => screen.getByRole('combobox', { name })

function open() {
  render(
    <MemoryRouter>
      <History />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const ready = () => waitFor(() => expect(text()).toContain('1.248 đột biến'))

async function choose(user: ReturnType<typeof userEvent.setup>, select: string, option: string) {
  await user.click(combo(select))
  await user.click(await screen.findByRole('option', { name: option }))
}

/** Tên của ô lịch nhiệt, đặt bằng aria-label hoặc title. */
const cellNames = () =>
  [...document.querySelectorAll('[aria-label], [title]')]
    .map((node) => node.getAttribute('aria-label') ?? node.getAttribute('title')!)
    .filter((name) => /^(Thứ (Hai|Ba|Tư|Năm|Sáu|Bảy)|Chủ [Nn]hật) \d{1,2}:00, [\d.]+ đột biến$/.test(name))

beforeEach(() => {
  // Chỉ giả đồng hồ, để mốc "Hôm nay" không phụ thuộc lúc chạy.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  resetFeed()
  setSnapshot({ closed_ms: NOW - MINUTE_MS })
  feed.getSpikeStats.mockResolvedValue(stats())
  feed.getSpikeEvents.mockResolvedValue({ total: 1248, events: [event()] })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('màn lịch sử', () => {
  it('mặc định hỏi 30 ngày, mọi cặp, mọi hướng, theo múi giờ của trình duyệt', async () => {
    open()
    await ready()
    expect(combo('Khoảng thời gian').textContent).toContain('30 ngày qua')
    expect(combo('Cặp').textContent).toContain('Tất cả cặp')
    expect(combo('Hướng').textContent).toContain('Mọi hướng')
    const query = statsQuery()
    expect(query.symbol).toBeUndefined()
    expect(query.direction).toBeUndefined()
    expect(query.to_ms).toBeGreaterThan(NOW - MINUTE_MS)
    expect((query.to_ms - query.from_ms) / DAY_MS).toBeGreaterThan(29)
    expect((query.to_ms - query.from_ms) / DAY_MS).toBeLessThan(31)
    expect(feed.getSpikeStats.mock.lastCall![1]).toBe(OFFSET)
    expect(eventsCall()[0]).toEqual(query)
    expect(eventsCall()[1]).toEqual({ offset: 0, limit: 50 })
  })

  it('hiện tổng số và khoảng dữ liệu thật', async () => {
    open()
    await ready()
    expect(text()).toContain(day(NOW - 31 * DAY_MS))
    expect(text()).toContain(day(NOW))
    expect(text()).not.toContain('Đang tích lũy dữ liệu')
  })

  it('chưa đủ 30 ngày thì nói dữ liệu có từ ngày nào', async () => {
    const from = NOW - 3 * DAY_MS
    feed.getSpikeStats.mockResolvedValue(stats({ data_from_ms: from }))
    open()
    await waitFor(() => expect(text()).toContain(`Đang tích lũy dữ liệu, mới có từ ${day(from)}`))
  })

  it('lịch nhiệt 7 × 24, mỗi ô có tên đọc được', async () => {
    open()
    await ready()
    const names = cellNames()
    expect(names).toHaveLength(168)
    expect(names).toContain('Thứ Hai 13:00, 4 đột biến')
    expect(names.some((name) => /^Thứ Ba 0?0:00, 2 đột biến$/.test(name))).toBe(true)
  })

  it('cột theo cặp, nhiều nhất đứng đầu', async () => {
    feed.getSpikeEvents.mockResolvedValue({ total: 0, events: [] })
    open()
    await ready()
    const [sol, btc, eth] = ['SOLUSDT', 'BTCUSDT', 'ETHUSDT'].map((symbol) => screen.getByText(symbol))
    expect(sol.compareDocumentPosition(btc) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(btc.compareDocumentPosition(eth) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(text()).toContain('812')
  })

  it('bảng sự kiện đủ cột, giá trị chưa biết là "—", giờ dẫn tới biểu đồ', async () => {
    const at = T0 - 90 * MINUTE_MS
    open()
    await ready()
    const link = await screen.findByRole('link', { name: new RegExp(time(at)) })
    expect(link.getAttribute('href')).toBe(`/chart/BTCUSDT?t=${at}`)
    const row = link.closest<HTMLElement>('tr, [role="row"]')!
    const content = row.textContent!
    for (const part of ['BTCUSDT', num(6.4, 1), DIRECTION_VI.buy, KIND_VI.large_orders, SEVERITY_VI.high, '—']) {
      expect(content).toContain(part)
    }
    expect(content).toMatch(/1,50?\s*triệu|1\.500\.000/)
    expect(content).toMatch(/\+0,50?%/)
    expect(content).toMatch(/-1,50?%/)
  })

  it('"7 ngày qua" và "Hôm nay" đổi khoảng hỏi', async () => {
    const user = open()
    await ready()
    await choose(user, 'Khoảng thời gian', '7 ngày qua')
    await waitFor(() => expect((statsQuery().to_ms - statsQuery().from_ms) / DAY_MS).toBeLessThan(8))
    expect((statsQuery().to_ms - statsQuery().from_ms) / DAY_MS).toBeGreaterThan(6)
    await choose(user, 'Khoảng thời gian', 'Hôm nay')
    const midnight = new Date(NOW).setHours(0, 0, 0, 0)
    await waitFor(() => expect(statsQuery().from_ms).toBe(midnight))
    expect(eventsCall()[0].from_ms).toBe(midnight)
  })

  it('chọn cặp và hướng đổi câu hỏi, chọn lại "tất cả" thì bỏ lọc', async () => {
    const user = open()
    await ready()
    await choose(user, 'Cặp', 'ETHUSDT')
    await choose(user, 'Hướng', DIRECTION_VI.sell)
    await waitFor(() => expect(statsQuery()).toMatchObject({ symbol: 'ETHUSDT', direction: 'sell' }))
    expect(eventsCall()[0]).toMatchObject({ symbol: 'ETHUSDT', direction: 'sell' })
    await choose(user, 'Cặp', 'Tất cả cặp')
    await choose(user, 'Hướng', 'Mọi hướng')
    await waitFor(() => expect(statsQuery().symbol).toBeUndefined())
    expect(statsQuery().direction).toBeUndefined()
  })

  it('phân trang 50 dòng và về trang đầu khi đổi bộ lọc', async () => {
    const user = open()
    await ready()
    await user.click(screen.getByRole('button', { name: 'Trang sau' }))
    await waitFor(() => expect(eventsCall()[1]).toEqual({ offset: 50, limit: 50 }))
    await user.click(screen.getByRole('button', { name: 'Trang sau' }))
    await waitFor(() => expect(eventsCall()[1]).toEqual({ offset: 100, limit: 50 }))
    await user.click(screen.getByRole('button', { name: 'Trang trước' }))
    await waitFor(() => expect(eventsCall()[1]).toEqual({ offset: 50, limit: 50 }))
    await choose(user, 'Cặp', 'SOLUSDT')
    await waitFor(() => expect(eventsCall()[0].symbol).toBe('SOLUSDT'))
    expect(eventsCall()[1]).toEqual({ offset: 0, limit: 50 })
  })

  it('tải lại khi có nến mới đóng', async () => {
    open()
    await ready()
    const before = [feed.getSpikeStats.mock.calls.length, feed.getSpikeEvents.mock.calls.length]
    vi.setSystemTime(NOW + MINUTE_MS)
    setSnapshot({ closed_ms: NOW })
    await waitFor(() => expect(feed.getSpikeStats.mock.calls.length).toBeGreaterThan(before[0]))
    expect(feed.getSpikeEvents.mock.calls.length).toBeGreaterThan(before[1])
  })

  it('đang tải', () => {
    feed.getSpikeStats.mockImplementation(() => new Promise(() => {}))
    feed.getSpikeEvents.mockImplementation(() => new Promise(() => {}))
    open()
    expect(screen.getAllByText(/Đang tải/).length).toBeGreaterThan(0)
  })

  it('không có đột biến nào', async () => {
    feed.getSpikeStats.mockResolvedValue(stats({ total: 0, by_symbol: [] }))
    feed.getSpikeEvents.mockResolvedValue({ total: 0, events: [] })
    open()
    expect((await screen.findAllByText(/Chưa có|Không có/)).length).toBeGreaterThan(0)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('không tải được thì "Thử lại" tải lại', async () => {
    feed.getSpikeStats.mockRejectedValue(new Error('hỏng'))
    feed.getSpikeEvents.mockRejectedValue(new Error('hỏng'))
    const user = open()
    const retries = await screen.findAllByRole('button', { name: 'Thử lại' })
    feed.getSpikeStats.mockResolvedValue(stats())
    feed.getSpikeEvents.mockResolvedValue({ total: 1248, events: [event()] })
    for (const retry of retries) if (retry.isConnected) await user.click(retry)
    await ready()
    expect(within(document.body).queryByRole('button', { name: 'Thử lại' })).toBeNull()
  })
})
