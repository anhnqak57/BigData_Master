// @vitest-environment jsdom
// Lỗi mức thấp của màn Biểu đồ: QA3-3 (lịch sử chưa biết) và QA3-4 (nhiều cảnh báo trong một phút).
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KChartProps } from '@/components/chart/KChart'
import { alertLabel, dayTime, SEVERITY_VI } from '@/lib/format'
import { MINUTE_MS, type Alert, type SpikeEvent } from '@/lib/types'
import { ChartPage } from '@/pages/Chart'
import { makeBar, T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const chart = vi.hoisted(() => ({ props: null as unknown }))
vi.mock('@/components/chart/KChart', () => ({
  KChart: (props: KChartProps) => {
    chart.props = props
    return null
  },
}))
const props = () => chart.props as KChartProps

const NONE = 'Không có cảnh báo'
/** Đầu một khung 5 phút. */
const AT = T0 - 10 * MINUTE_MS
const OLD = T0 - 10 * 1440 * MINUTE_MS

const alert = (patch: Pick<Alert, 'alert_type' | 'direction' | 'metrics'> & Partial<Alert>): Alert => {
  const at = patch.event_time_ms ?? AT
  return { alert_id: `${patch.alert_type}|BTCUSDT|${at}`, symbol: 'BTCUSDT', event_time_ms: at, severity: 'medium', ...patch }
}
const spike = (patch: Partial<Alert> = {}) =>
  alert({ alert_type: 'VOLUME_SPIKE', direction: 'buy', kind: 'large_orders', severity: 'high', metrics: { volume_z: 6.2, quote_volume: 100_000 }, ...patch })
const whale = (patch: Partial<Alert> = {}) =>
  alert({ alert_type: 'WHALE', direction: 'sell', metrics: { quote_quantity: 900_000, vwap: 100, threshold: 500_000 }, ...patch })
const priceSpike = (patch: Partial<Alert> = {}) =>
  alert({ alert_type: 'PRICE_SPIKE', direction: 'sell', metrics: { return_z: -4.2, return_pct: -1.3 }, ...patch })

const oldEvent: SpikeEvent = {
  symbol: 'BTCUSDT',
  window_start_ms: OLD,
  severity: 'high',
  direction: 'buy',
  kind: 'crowd',
  volume_z: 6.3,
  quote_volume: 100_000,
  fwd_return_5m: null,
  fwd_return_15m: null,
  fwd_return_60m: null,
}
const oldLabel = alertLabel(spike({ kind: 'crowd' }))

const open = (t?: number) =>
  render(
    <MemoryRouter initialEntries={[`/chart/BTCUSDT${t === undefined ? '' : `?t=${t}`}`]}>
      <Routes>
        <Route path="chart/:symbol?" element={<ChartPage />} />
      </Routes>
    </MemoryRouter>,
  )

const card = () => screen.getByRole('heading', { name: /^Sự kiện/ }).closest('section')!
const cardText = () => card().textContent ?? ''
const times = (part: string) => cardText().split(part).length - 1

/** Chờ nến của phút đang chọn về xong, để không đọc nhầm trạng thái tải nến. */
async function settled() {
  await waitFor(() => expect(feed.getBars).toHaveBeenCalled())
  await act(async () => {})
}

beforeEach(() => {
  resetFeed()
  chart.props = null
  feed.getBars.mockImplementation(async (_symbol, _period, page) => [
    makeBar({ window_start_ms: (page?.before ?? T0) - MINUTE_MS }),
  ])
})

describe('QA3-3: đột biến cũ khi lịch sử chưa trả lời', () => {
  it('đang tải thì nói đang tải, không nói "Không có cảnh báo"', async () => {
    feed.getSpikeEvents.mockReturnValue(new Promise(() => {}))
    open(OLD)
    await settled()
    expect(cardText()).not.toContain(NONE)
    expect(cardText()).toMatch(/đang tải/i)
  })

  it('tải hỏng thì không nói "Không có cảnh báo" và "Thử lại" đọc lại lịch sử', async () => {
    feed.getSpikeEvents.mockRejectedValue(new Error('hỏng'))
    open(OLD)
    await settled()
    expect(cardText()).not.toContain(NONE)
    const retry = screen.getByRole('button', { name: 'Thử lại' })
    feed.getSpikeEvents.mockClear()
    feed.getSpikeEvents.mockResolvedValue({ total: 1, events: [oldEvent] })
    await userEvent.click(retry)
    expect(feed.getSpikeEvents).toHaveBeenCalled()
    await waitFor(() => expect(cardText()).toContain(oldLabel))
  })

  it.each([
    ['đang chờ', () => new Promise<never>(() => {})],
    ['hỏng', () => Promise.reject(new Error('hỏng'))],
  ])('lịch sử %s: cảnh báo trực tiếp của phút đó vẫn hiện', async (_name, answer) => {
    feed.getSpikeEvents.mockImplementation(answer)
    setSnapshot({ alerts: [spike()] })
    open(AT)
    await settled()
    expect(cardText()).toContain(alertLabel(spike()))
    expect(cardText()).not.toContain(NONE)
  })

  it('tải được mà không có sự kiện thì vẫn ghi "Không có cảnh báo"', async () => {
    open(OLD)
    await settled()
    expect(cardText()).toContain(NONE)
  })
})

describe('QA3-4: thẻ sự kiện nói về mọi cảnh báo của phút đang chọn', () => {
  it('cá voi cùng phút với đột biến khối lượng: hiện cả hai, đột biến đứng trước', async () => {
    setSnapshot({ alerts: [whale(), spike()] })
    open(AT)
    await settled()
    expect(cardText()).toContain(alertLabel(spike()))
    expect(cardText()).toContain(alertLabel(whale()))
    expect(cardText().indexOf(alertLabel(spike()))).toBeLessThan(cardText().indexOf(alertLabel(whale())))
  })

  it('phút chỉ có một đột biến thì đọc như cũ, không kéo cảnh báo phút bên cạnh', async () => {
    setSnapshot({ alerts: [whale({ event_time_ms: AT + MINUTE_MS }), spike()] })
    open(AT)
    await settled()
    expect(times(alertLabel(spike()))).toBe(1)
    expect(times(SEVERITY_VI.high)).toBe(1)
    expect(cardText()).not.toContain(alertLabel(whale()))
    expect(cardText()).not.toContain(NONE)
  })

  /** Đổi sang khung 5m rồi bấm nến bắt đầu lúc AT. */
  async function clickFiveMinuteCandle(alerts: Alert[]) {
    setSnapshot({ alerts })
    open()
    await userEvent.click(screen.getByRole('tab', { name: '5m' }))
    await act(async () => props().onSelectTime(AT))
    await settled()
  }

  it('khung 5m: nến chỉ có biến động giá thì hiện cảnh báo đó', async () => {
    const price = priceSpike({ event_time_ms: AT + 2 * MINUTE_MS })
    // Đột biến ở nến khác để lựa chọn mặc định không trùng nến được bấm.
    await clickFiveMinuteCandle([price, spike({ event_time_ms: AT - 20 * MINUTE_MS })])
    expect(cardText()).not.toContain(NONE)
    expect(cardText()).toContain(alertLabel(price))
  })

  it('khung 5m: nến có đột biến khối lượng vẫn mở phút đột biến, dù có cảnh báo sớm hơn', async () => {
    const volume = spike({ event_time_ms: AT + 3 * MINUTE_MS })
    await clickFiveMinuteCandle([volume, priceSpike({ event_time_ms: AT + MINUTE_MS })])
    expect(screen.getByRole('heading', { name: `Sự kiện · ${dayTime(AT + 3 * MINUTE_MS)}` })).toBeTruthy()
    expect(cardText()).toContain(alertLabel(volume))
  })
})
