// @vitest-environment jsdom
// QA1-1: đột biến cũ hơn cửa sổ trực tiếp vẫn phải hiện trên màn biểu đồ.
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KChartProps } from '@/components/chart/KChart'
import { DIRECTION_VI, KIND_VI, SEVERITY_VI } from '@/lib/format'
import { MINUTE_MS, type SpikeEvent } from '@/lib/types'
import { ChartPage } from '@/pages/Chart'
import { makeBar, T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const chart = vi.hoisted(() => ({ props: null as unknown }))
vi.mock('@/components/chart/KChart', () => ({
  KChart: (props: KChartProps) => {
    chart.props = props
    return null
  },
}))
const props = () => chart.props as KChartProps

const AT = T0 - 10 * 1440 * MINUTE_MS
const bar = makeBar({ window_start_ms: AT, volume_z: 6.3 })
const event: SpikeEvent = {
  symbol: 'BTCUSDT',
  window_start_ms: AT,
  severity: 'high',
  direction: 'buy',
  kind: 'crowd',
  volume_z: 6.3,
  quote_volume: bar.quote_volume,
  fwd_return_5m: null,
  fwd_return_15m: null,
  fwd_return_60m: null,
}

/** Nguồn chỉ trả sự kiện khi truy vấn đúng cặp và khoảng thời gian có chứa nó. */
function serveHistory(events: SpikeEvent[]) {
  feed.getSpikeEvents.mockImplementation(async (query, page) => {
    const found = events.filter(
      (e) => query.symbol === e.symbol && e.window_start_ms >= query.from_ms && e.window_start_ms < query.to_ms,
    )
    return { total: found.length, events: found.slice(page.offset, page.offset + page.limit) }
  })
}

const open = () =>
  render(
    <MemoryRouter initialEntries={[`/chart/BTCUSDT?t=${AT}`]}>
      <Routes>
        <Route path="chart/:symbol?" element={<ChartPage />} />
      </Routes>
    </MemoryRouter>,
  )

const text = () => document.body.textContent ?? ''

beforeEach(() => {
  resetFeed()
  chart.props = null
  feed.getBars.mockImplementation(async () => [bar])
})

describe('sự kiện cũ hơn cửa sổ trực tiếp', () => {
  it('thẻ sự kiện hiện hướng, kiểu và mức độ lấy từ lịch sử', async () => {
    serveHistory([event])
    open()
    expect(await screen.findByText(`${DIRECTION_VI.buy} · ${KIND_VI.crowd}`)).toBeTruthy()
    expect(screen.getByText(SEVERITY_VI.high)).toBeTruthy()
    expect(text()).not.toContain('Không có cảnh báo')
  })

  it('biểu đồ nhận cảnh báo đột biến của phút đó', async () => {
    serveHistory([event])
    open()
    await waitFor(() =>
      expect(props().alerts).toContainEqual(expect.objectContaining({ event_time_ms: AT, alert_type: 'VOLUME_SPIKE' })),
    )
  })

  it('lịch sử không có sự kiện thì thẻ vẫn ghi "Không có cảnh báo"', async () => {
    serveHistory([])
    open()
    expect(await screen.findByText('Không có cảnh báo')).toBeTruthy()
  })
})
