// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { day, time } from '@/lib/format'
import type { Alert, CoinCluster, ModelInfo, RuleAlert } from '@/lib/types'
import { Monitor } from '@/pages/Monitor'
import { makeSeries, T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const GROUPS = ['Ổn định', 'Trung bình', 'Biến động mạnh']
const cluster = (symbol: string, id: CoinCluster['cluster']): CoinCluster => ({
  symbol,
  cluster: id,
  return_std_pct: 0.1,
  avg_quote_volume: 1000,
  spikes_per_day: 1,
})
const info = (id: ModelInfo['id'], metrics: ModelInfo['metrics']): ModelInfo => ({
  id,
  version: '1',
  trained_at_ms: T0,
  metrics,
  baseline_rmse: null,
})

const shared: Alert = {
  alert_id: 'VOLUME_SPIKE|ETHUSDT|1',
  alert_type: 'VOLUME_SPIKE',
  symbol: 'ETHUSDT',
  event_time_ms: T0 - 120_000,
  severity: 'high',
  direction: 'buy',
  kind: 'crowd',
  metrics: { volume_z: 6.5, quote_volume: 900_000 },
}
const own: RuleAlert = {
  alert_id: `RULE|r1|SOLUSDT|${T0 - 60_000}`,
  rule_id: 'r1',
  rule_name: 'Mua lớn của tôi',
  symbol: 'SOLUSDT',
  event_time_ms: T0 - 60_000,
  metrics: { volume_z: 4.2, taker_buy_ratio: 0.81 },
}

const text = () => document.body.textContent ?? ''
const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

function SignInProbe() {
  const { state } = useLocation()
  return <p>Trang đăng nhập, về {(state as { from?: string } | null)?.from ?? '/'}</p>
}

function open() {
  render(
    <MemoryRouter>
      <Routes>
        <Route index element={<Monitor />} />
        <Route path="login" element={<SignInProbe />} />
      </Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

const openMine = async () => {
  const user = open()
  await user.click(screen.getByRole('tab', { name: 'Của tôi' }))
  return user
}

beforeEach(() => {
  resetFeed()
  feed.getMarket.mockResolvedValue(
    Object.fromEntries(
      ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map((symbol) => [symbol, makeSeries(3, { symbol, window_start_ms: T0 - 120_000 })]),
    ),
  )
})

describe('lịch nhiệt theo cụm', () => {
  it('nhóm Ổn định, Trung bình, Biến động mạnh kèm chú thích mô hình', async () => {
    feed.getClusters.mockResolvedValue([
      cluster('SOLUSDT', 'volatile'),
      cluster('BTCUSDT', 'stable'),
      cluster('ETHUSDT', 'medium'),
    ])
    feed.getModels.mockResolvedValue([info('m1_anomaly', { auc: 0.87 }), info('m3_clusters', { silhouette: 0.41 })])
    open()
    await screen.findByText('Biến động mạnh')
    await screen.findByText('SOLUSDT')
    const [stable, medium, volatile] = GROUPS.map((name) => screen.getByText(name))
    const [btc, eth, sol] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map((symbol) => screen.getByText(symbol))
    const order = [stable, btc, medium, eth, volatile, sol]
    order.slice(1).forEach((node, i) => expect(follows(order[i], node)).toBe(true))
    await waitFor(() => expect(text()).toMatch(/0,87/))
    expect(text()).toMatch(/0,41/)
    expect(text()).toContain(day(T0))
    expect(text()).not.toContain('Chưa có mô hình phân cụm')
  })

  it('chưa có cụm thì một danh sách không nhóm', async () => {
    open()
    expect(await screen.findByText(/Chưa có mô hình phân cụm/)).toBeTruthy()
    expect(await screen.findByText('BTCUSDT')).toBeTruthy()
    for (const name of GROUPS) expect(screen.queryByText(name)).toBeNull()
  })
})

describe('hai danh sách cảnh báo', () => {
  it('khách ở "Của tôi" thấy liên kết đăng nhập, đăng nhập xong quay lại đây', async () => {
    setSnapshot({ alerts: [shared] })
    const user = await openMine()
    expect(screen.queryByRole('link', { name: /ETHUSDT/ })).toBeNull()
    await user.click(screen.getByRole('link', { name: /đăng nhập/i }))
    expect(screen.getByText('Trang đăng nhập, về /')).toBeTruthy()
  })

  it('chưa có cảnh báo riêng thì nói vậy và dẫn tới quy tắc', async () => {
    setSnapshot({ session: { username: 'manh' }, alerts: [shared] })
    await openMine()
    expect(screen.getByText(/(Chưa|Không) có[^.]*cảnh báo/)).toBeTruthy()
    expect(screen.getAllByRole('link').some((link) => link.getAttribute('href') === '/rules')).toBe(true)
    expect(screen.queryByRole('link', { name: /ETHUSDT/ })).toBeNull()
  })

  it('AT-05: cảnh báo của tôi có tên quy tắc, cặp, giờ, chỉ số và dẫn tới đúng phút', async () => {
    setSnapshot({ session: { username: 'manh' }, alerts: [shared], my_alerts: [own] })
    await openMine()
    const link = screen.getByRole('link', { name: /Mua lớn của tôi/ })
    expect(link.getAttribute('href')).toBe(`/chart/SOLUSDT?t=${own.event_time_ms}`)
    expect(link.textContent).toContain('SOLUSDT')
    expect(link.textContent).toContain(time(own.event_time_ms))
    expect(link.textContent).toMatch(/4,2/)
    expect(link.textContent).toMatch(/0,81|81%/)
    expect(screen.queryByRole('link', { name: /ETHUSDT/ })).toBeNull()
  })

  it('"Tất cả" không lẫn cảnh báo riêng', async () => {
    setSnapshot({ session: { username: 'manh' }, alerts: [shared], my_alerts: [own] })
    open()
    expect(screen.getByRole('tab', { name: 'Tất cả' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('link', { name: /ETHUSDT/ })).toBeTruthy()
    expect(screen.queryByText(/Mua lớn của tôi/)).toBeNull()
  })
})

describe('số đột biến hôm nay', () => {
  it('số đầu tiên kèm số đột biến khối lượng', async () => {
    feed.getOverview.mockResolvedValue({
      alerts_today: 12,
      alerts_yesterday: null,
      spikes_today: 7,
      hottest: null,
      quote_volume_24h: 0,
      quote_volume_prev_24h: null,
      whales_1h: 0,
      whales_prev_1h: 0,
    } as never)
    open()
    await waitFor(() => expect(text()).toContain('trong đó 7 đột biến khối lượng'))
  })
})
