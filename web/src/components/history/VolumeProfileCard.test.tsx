// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { num } from '@/lib/format'
import { T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { VolumeProfileCard } from './VolumeProfileCard'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const median = (hour: number) => 100_000 + hour * 1000
const p95 = (hour: number) => 500_000 + hour * 1000
const baseline = Array.from({ length: 24 }, (_, hour_utc) => ({ hour_utc, median: median(hour_utc), p95: p95(hour_utc) }))

const NOW = T0 + 30 * 60_000

beforeEach(() => {
  // Chỉ giả đồng hồ lịch; giữ timer thật để Testing Library chờ được.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  resetFeed()
  feed.getVolumeBaseline.mockImplementation(async () => baseline)
})
afterEach(() => {
  vi.useRealTimers()
})

/** Giờ theo múi giờ trình duyệt của một giờ UTC trong ngày hiện tại. */
const localHour = (hourUtc: number) => new Date(new Date(NOW).setUTCHours(hourUtc, 0, 0, 0)).getHours()
const hourPattern = (hour: number) => new RegExp(`(?<!\\d)0?${hour}(:\\d\\d|h| giờ)`)

/** Mọi đoạn chữ người dùng đọc được: nội dung, title và aria-label của từng phần tử. */
function readable(): { element: Element; text: string }[] {
  return [...document.body.querySelectorAll('*')].flatMap((element) =>
    [element.textContent, element.getAttribute('title'), element.getAttribute('aria-label')].flatMap((text) =>
      text ? [{ element, text }] : [],
    ),
  )
}

/** Mục của đúng một giờ: đoạn chữ có giờ đó, trung vị của nó và không lẫn trung vị giờ khác. */
function entry(hourUtc: number) {
  return readable().find(
    ({ text }) =>
      text.includes(num(median(hourUtc))) &&
      hourPattern(localHour(hourUtc)).test(text) &&
      baseline.every((row) => row.hour_utc === hourUtc || !text.includes(num(row.median))),
  )
}

describe('VolumeProfileCard', () => {
  test('đọc được trung vị và phân vị 95 của đủ 24 giờ theo múi giờ trình duyệt', async () => {
    render(<VolumeProfileCard symbol="ETHUSDT" />)
    await waitFor(() => expect(entry(0)).toBeTruthy())
    expect(feed.getVolumeBaseline).toHaveBeenCalledWith('ETHUSDT')
    const all = readable().map((item) => item.text).join('\n')
    for (let hour = 0; hour < 24; hour++) {
      expect(entry(hour), `giờ UTC ${hour}`).toBeTruthy()
      expect(all).toContain(num(p95(hour)))
    }
  })

  test('tiêu đề nêu tên cặp', async () => {
    render(<VolumeProfileCard symbol="ETHUSDT" />)
    expect(await screen.findByRole('heading', { name: /ETHUSDT/ })).toBeTruthy()
  })

  test('đánh dấu giờ hiện tại', async () => {
    render(<VolumeProfileCard symbol="BTCUSDT" />)
    await waitFor(() => expect(entry(0)).toBeTruthy())
    const marked = [
      ...document.querySelectorAll('[aria-current]:not([aria-current="false"])'),
      ...readable().filter(({ text }) => /hiện tại/i.test(text)).map((item) => item.element),
    ]
    const hour = hourPattern(new Date(NOW).getHours())
    const names = (element: Element) =>
      [element.textContent, element.getAttribute('title'), element.getAttribute('aria-label')].join(' ')
    expect(marked.some((element) => hour.test(names(element)))).toBe(true)
  })

  test('tải lỗi thì có Thử lại và tải lại được', async () => {
    feed.getVolumeBaseline.mockRejectedValueOnce(new Error('hỏng'))
    render(<VolumeProfileCard symbol="BTCUSDT" />)
    await userEvent.click(await screen.findByRole('button', { name: 'Thử lại' }))
    await waitFor(() => expect(entry(0)).toBeTruthy())
  })

  test('đang tải thì báo trạng thái', () => {
    feed.getVolumeBaseline.mockImplementation(() => new Promise(() => {}))
    render(<VolumeProfileCard symbol="BTCUSDT" />)
    expect(screen.getByRole('status').textContent).toMatch(/Đang tải/)
  })
})
