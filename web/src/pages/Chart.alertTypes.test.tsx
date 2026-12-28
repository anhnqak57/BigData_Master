// @vitest-environment jsdom
// QA2-5: mở biểu đồ từ cảnh báo loại nào thì thẻ sự kiện cũng phải nói về cảnh báo đó.
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { alertLabel, dayTime } from '@/lib/format'
import { MINUTE_MS, type Alert } from '@/lib/types'
import { ChartPage } from '@/pages/Chart'
import { makeBar, T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))
vi.mock('@/components/chart/KChart', () => ({ KChart: () => null }))

const AT = T0 - 5 * MINUTE_MS

const alert = (patch: Pick<Alert, 'alert_type' | 'direction' | 'metrics'>): Alert => ({
  alert_id: `${patch.alert_type}|BTCUSDT|${AT}`,
  symbol: 'BTCUSDT',
  event_time_ms: AT,
  severity: 'medium',
  ...patch,
})

/** Mở biểu đồ tại phút AT và trả về thẻ sự kiện đã tải xong. */
async function eventCard(alerts: Alert[]) {
  setSnapshot({ alerts })
  render(
    <MemoryRouter initialEntries={[`/chart/BTCUSDT?t=${AT}`]}>
      <Routes>
        <Route path="chart/:symbol?" element={<ChartPage />} />
      </Routes>
    </MemoryRouter>,
  )
  const card = (await screen.findByRole('heading', { name: `Sự kiện · ${dayTime(AT)}` })).closest('section')!
  await within(card).findByText('Z-score khối lượng')
  return card
}

beforeEach(() => {
  resetFeed()
  feed.getBars.mockResolvedValue([makeBar({ window_start_ms: AT })])
})

describe('thẻ sự kiện mở từ cảnh báo không phải đột biến khối lượng', () => {
  it.each([
    alert({ alert_type: 'WHALE', direction: 'buy', metrics: { quote_quantity: 1_200_000, vwap: 100, threshold: 500_000 } }),
    alert({ alert_type: 'PRICE_SPIKE', direction: 'sell', metrics: { return_z: -4.2, return_pct: -1.3 } }),
    alert({ alert_type: 'ML_PUMP_DUMP', direction: 'mixed', metrics: { anomaly_score: 0.91 } }),
  ])('$alert_type: hiện nhãn của cảnh báo', async (item) => {
    const card = await eventCard([item])
    expect(card.textContent).not.toContain('Không có cảnh báo')
    expect(card.textContent).toContain(alertLabel(item))
  })

  it('phút không có cảnh báo nào vẫn ghi "Không có cảnh báo"', async () => {
    const card = await eventCard([])
    expect(card.textContent).toContain('Không có cảnh báo')
  })
})
