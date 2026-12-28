// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { dayTime, num } from '@/lib/format'
import { MINUTE_MS, type Alert, type Bar } from '@/lib/types'
import { makeBar, T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { EventCard } from './EventCard'
import { WhaleCard } from './WhaleCard'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

beforeEach(resetFeed)

const AT = T0 - 10 * MINUTE_MS

const closed = makeBar({
  window_start_ms: AT,
  quote_volume: 1_184_000,
  trade_count: 3846,
  taker_buy_ratio: 0.81,
  volume_z: 6.2,
  volume_ratio: 2.3,
  trade_count_ratio: 1.7,
})

const alert: Alert = {
  alert_id: `VOLUME_SPIKE|BTCUSDT|${AT}`,
  alert_type: 'VOLUME_SPIKE',
  symbol: 'BTCUSDT',
  event_time_ms: AT,
  severity: 'high',
  direction: 'buy',
  kind: 'large_orders',
  metrics: { volume_z: 6.2 },
}

const show = (node: ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>)
const showCard = (selectedMs: number | null, event?: Alert) =>
  show(<EventCard symbol="BTCUSDT" selectedMs={selectedMs} alert={event} closedMs={T0} />)
const serve = (bar: Bar) => feed.getBars.mockImplementation(async () => [bar])
const text = () => document.body.textContent ?? ''

describe('EventCard', () => {
  test('nến đã đóng hiện đủ chỉ số, hướng, kiểu và mức độ', async () => {
    serve(closed)
    showCard(AT, alert)
    expect(await screen.findByText('6,2')).toBeTruthy()
    expect(screen.getByRole('heading', { name: `Sự kiện · ${dayTime(AT)}` })).toBeTruthy()
    for (const value of ['gấp 2,3 lần', num(1_184_000), '81%', `${num(1_184_000 / 3846)} USDT`, `${num(3846)} · gấp 1,7 lần`])
      expect(screen.getByText(value)).toBeTruthy()
    expect(screen.getByText('Mua · Lệnh lớn')).toBeTruthy()
    expect(screen.getByText('Cao')).toBeTruthy()
  })

  test('nến đang chạy nói rõ chỉ số so sánh chưa có', async () => {
    serve(makeBar({ window_start_ms: AT, closed: false, volume_z: null, volume_ratio: null, trade_count_ratio: null }))
    showCard(AT)
    expect(await screen.findByText(/Nến đang chạy/)).toBeTruthy()
    expect(screen.getByText('Không có cảnh báo')).toBeTruthy()
    expect(text()).not.toMatch(/đang tích lũy dữ liệu/i)
  })

  test('chưa đủ 20 nến lịch sử thì ghi đang tích lũy dữ liệu', async () => {
    serve(makeBar({ window_start_ms: AT, history_bars: 7, volume_z: null, volume_ratio: null, trade_count_ratio: null }))
    showCard(AT)
    expect(await screen.findByText(/Đang tích lũy dữ liệu \(7\/20 nến lịch sử\)/)).toBeTruthy()
  })

  test('tải lỗi thì có Thử lại và tải lại được', async () => {
    feed.getBars.mockRejectedValueOnce(new Error('mất mạng'))
    feed.getBars.mockImplementation(async () => [closed])
    showCard(AT, alert)
    await userEvent.click(await screen.findByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('6,2')).toBeTruthy()
  })

  test('chưa chọn nến thì hướng dẫn cách chọn', () => {
    showCard(null)
    expect(screen.getByText('Bấm một nến hoặc một cảnh báo để xem chi tiết.')).toBeTruthy()
  })

  test('thời điểm không có nến thì nói không có', async () => {
    serve(makeBar({ window_start_ms: AT - MINUTE_MS }))
    showCard(AT)
    expect(await screen.findByText('Không có nến 1 phút nào ở thời điểm này.')).toBeTruthy()
  })
})

describe('WhaleCard', () => {
  test('mỗi lệnh cá voi là một liên kết tới phút của nó', () => {
    const whale: Alert = {
      ...alert,
      alert_id: 'w1',
      alert_type: 'WHALE',
      direction: 'sell',
      kind: undefined,
      metrics: { quote_quantity: 530_900, vwap: 100, threshold: 200_000 },
    }
    show(<WhaleCard symbol="BTCUSDT" whales={[whale]} />)
    const link = screen.getByRole('link')
    expect(link.getAttribute('href')).toBe(`/chart/BTCUSDT?t=${AT}`)
    expect(link.textContent).toContain(dayTime(AT))
    expect(link.textContent).toContain('Bán')
    expect(link.textContent).toContain(`${num(530_900)} USDT`)
  })

  test('chưa có lệnh nào thì nói chưa có', () => {
    show(<WhaleCard symbol="BTCUSDT" whales={[]} />)
    expect(screen.getByText('Chưa có lệnh cá voi nào của cặp này.')).toBeTruthy()
  })
})
