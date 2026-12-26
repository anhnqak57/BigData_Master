// @vitest-environment jsdom
// QA2-14: khối số liệu nào tải hỏng cũng phải báo lỗi và có "Thử lại" (đặc tả mục 4, BS 3.1).
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CoinCluster, ModelInfo, Overview } from '@/lib/types'
import { Monitor } from '@/pages/Monitor'
import { makeSeries, T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const overview: Overview = {
  alerts_today: 12,
  alerts_yesterday: null,
  spikes_today: 7,
  hottest: null,
  quote_volume_24h: 0,
  quote_volume_prev_24h: null,
  whales_1h: 3,
  whales_prev_1h: 3,
}
const clusters: CoinCluster[] = [
  { symbol: 'BTCUSDT', cluster: 'stable', return_std_pct: 0.1, avg_quote_volume: 1000, spikes_per_day: 1 },
]
const models: ModelInfo[] = [
  { id: 'm1_anomaly', version: '1', trained_at_ms: T0, metrics: { auc: 0.87 }, baseline_rmse: null },
]

const text = () => document.body.textContent ?? ''

function open() {
  render(
    <MemoryRouter>
      <Monitor />
    </MemoryRouter>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  resetFeed()
  feed.getMarket.mockResolvedValue({ BTCUSDT: makeSeries(3, { window_start_ms: T0 - 120_000 }) })
  feed.getOverview.mockResolvedValue(overview)
  feed.getClusters.mockResolvedValue(clusters)
  feed.getModels.mockResolvedValue(models)
})

describe('bốn số tổng quan tải hỏng', () => {
  it('báo lỗi, "Thử lại" gọi lại getOverview và hiện số', async () => {
    feed.getOverview.mockRejectedValueOnce(new Error('hỏng'))
    const user = open()
    // Chấp nhận một nút cho cả dải hoặc mỗi ô một nút.
    const [retry] = await screen.findAllByRole('button', { name: 'Thử lại' })
    expect(text()).toMatch(/Không tải được/)
    const calls = feed.getOverview.mock.calls.length
    await user.click(retry)
    expect(feed.getOverview.mock.calls.length).toBeGreaterThan(calls)
    await waitFor(() => expect(text()).toContain('trong đó 7 đột biến khối lượng'))
    expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull()
  })

  it('lịch nhiệt vẫn hiện', async () => {
    feed.getOverview.mockRejectedValue(new Error('hỏng'))
    open()
    expect(await screen.findByText('BTCUSDT')).toBeTruthy()
  })
})

describe.each(['getClusters', 'getModels'] as const)('%s tải hỏng', (method) => {
  it('khối mô hình có "Thử lại", bấm thì gọi lại và hiện chỉ số', async () => {
    feed[method].mockRejectedValueOnce(new Error('hỏng'))
    const user = open()
    const retry = await screen.findByRole('button', { name: 'Thử lại' })
    expect(text()).toMatch(/Không tải được/)
    const calls = feed[method].mock.calls.length
    await user.click(retry)
    expect(feed[method].mock.calls.length).toBeGreaterThan(calls)
    await waitFor(() => expect(text()).toMatch(/0,87/))
    expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull()
  })

  it('lịch nhiệt và số tổng quan vẫn hiện', async () => {
    feed[method].mockRejectedValue(new Error('hỏng'))
    open()
    expect(await screen.findByText('BTCUSDT')).toBeTruthy()
    await waitFor(() => expect(text()).toContain('trong đó 7 đột biến khối lượng'))
  })
})

describe('mọi thứ tải được', () => {
  it('hiện số và chỉ số mô hình, không báo lỗi, không có "Thử lại"', async () => {
    open()
    await waitFor(() => expect(text()).toContain('trong đó 7 đột biến khối lượng'))
    await waitFor(() => expect(text()).toMatch(/0,87/))
    expect(await screen.findByText('BTCUSDT')).toBeTruthy()
    expect(text()).not.toMatch(/Không tải được/)
    expect(screen.queryByRole('button', { name: 'Thử lại' })).toBeNull()
  })
})
