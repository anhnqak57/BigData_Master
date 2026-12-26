// @vitest-environment jsdom
// QA2-4: lật trang tải hỏng không được hiện dòng cũ dưới số trang mới.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MINUTE_MS, type SpikeEvent } from '@/lib/types'
import { History } from '@/pages/History'
import { T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))
vi.mock('@/components/chart/KChart', () => ({ KChart: () => null }))

const AT = T0 - 90 * MINUTE_MS
const event: SpikeEvent = {
  symbol: 'BTCUSDT',
  window_start_ms: AT,
  severity: 'high',
  direction: 'buy',
  kind: 'crowd',
  volume_z: 6.4,
  quote_volume: 1_500_000,
  fwd_return_5m: null,
  fwd_return_15m: null,
  fwd_return_60m: null,
}

beforeEach(() => {
  resetFeed()
})

describe('trang 2 tải hỏng', () => {
  it('báo lỗi, có "Thử lại", và không ghi "Trang 2" trên các dòng của trang 1', async () => {
    feed.getSpikeEvents.mockRejectedValue(new Error('hỏng')).mockResolvedValueOnce({ total: 120, events: [event] })
    render(
      <MemoryRouter>
        <History />
      </MemoryRouter>,
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Trang sau' }))

    expect(await screen.findByRole('button', { name: 'Thử lại' })).toBeTruthy()
    expect(document.body.textContent).toMatch(/Không tải được/)
    const oldRow = document.querySelector(`a[href="/chart/BTCUSDT?t=${AT}"]`)
    expect(oldRow !== null && /Trang 2 \//.test(document.body.textContent!)).toBe(false)
  })
})
