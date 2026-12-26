// @vitest-environment jsdom
// QA4-1: mở biểu đồ từ tab "Của tôi" thì thẻ sự kiện phải nêu quy tắc đã phát cảnh báo, sau các cảnh báo hệ thống.
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { alertLabel, dayTime } from '@/lib/format'
import { MINUTE_MS, type Alert, type RuleAlert } from '@/lib/types'
import { ChartPage } from '@/pages/Chart'
import { makeBar, T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))
vi.mock('@/components/chart/KChart', () => ({ KChart: () => null }))

const AT = T0 - 5 * MINUTE_MS

const ownAlert = (rule_id: string, rule_name: string, symbol = 'BTCUSDT', event_time_ms = AT): RuleAlert => ({
  alert_id: `RULE|${rule_id}|${symbol}|${event_time_ms}`,
  rule_id,
  rule_name,
  symbol,
  event_time_ms,
  metrics: { taker_buy_ratio: 0.65 },
})

const whale: Alert = {
  alert_id: `WHALE|BTCUSDT|${AT}`,
  alert_type: 'WHALE',
  symbol: 'BTCUSDT',
  event_time_ms: AT,
  severity: 'medium',
  direction: 'buy',
  metrics: { quote_quantity: 1_200_000, vwap: 100, threshold: 500_000 },
}

/** Mở biểu đồ tại phút AT và trả về thẻ sự kiện đã tải xong. */
async function eventCard() {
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

const signIn = (my_alerts: RuleAlert[], alerts: Alert[] = []) => setSnapshot({ session: { username: 'tester' }, my_alerts, alerts })

beforeEach(() => {
  resetFeed()
  feed.getBars.mockResolvedValue([makeBar({ window_start_ms: AT })])
})

describe('thẻ sự kiện và cảnh báo riêng', () => {
  it('phút chỉ có cảnh báo riêng: nêu tên từng quy tắc, không ghi "Không có cảnh báo"', async () => {
    signIn([ownAlert('r1', 'Mua chủ động cao'), ownAlert('r2', 'Khối lượng lạ')])
    const card = await eventCard()
    expect(card.textContent).not.toContain('Không có cảnh báo')
    expect(card.textContent).toContain('Mua chủ động cao')
    expect(card.textContent).toContain('Khối lượng lạ')
  })

  it('phút có cả cảnh báo hệ thống và cảnh báo riêng: nêu cả hai, hệ thống trước', async () => {
    signIn([ownAlert('r1', 'Mua chủ động cao')], [whale])
    const text = (await eventCard()).textContent
    expect(text).toContain(alertLabel(whale))
    expect(text).toContain('Mua chủ động cao')
    expect(text.indexOf(alertLabel(whale))).toBeLessThan(text.indexOf('Mua chủ động cao'))
  })

  it('khách ở phút không có cảnh báo nào vẫn đọc "Không có cảnh báo"', async () => {
    const card = await eventCard()
    expect(card.textContent).toContain('Không có cảnh báo')
  })

  it.each([
    ['cặp khác cùng phút', ownAlert('r1', 'Mua chủ động cao', 'ETHUSDT')],
    ['cùng cặp ở phút kế sau', ownAlert('r1', 'Mua chủ động cao', 'BTCUSDT', AT + MINUTE_MS)],
  ])('không hiện cảnh báo riêng của %s', async (_, item) => {
    signIn([item])
    const card = await eventCard()
    expect(card.textContent).toContain('Không có cảnh báo')
    expect(card.textContent).not.toContain('Mua chủ động cao')
  })
})
