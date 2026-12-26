// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { dayTime } from '@/lib/format'
import { MINUTE_MS, type CoinCluster, type ModelInfo } from '@/lib/types'
import { makeBar, T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { ModelCard } from './ModelCard'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

beforeEach(resetFeed)

const TRAINED = T0 - 3 * 86_400_000

const model = (id: ModelInfo['id'], metrics: ModelInfo['metrics'], baseline_rmse: number | null = null): ModelInfo => ({
  id,
  version: 'v3',
  trained_at_ms: TRAINED,
  metrics,
  baseline_rmse,
})

const models = [
  model('m1_anomaly', { auc: 0.83 }),
  model('m2_up_15m', { auc: 0.57, accuracy: 0.54 }),
  model('m3_clusters', { silhouette: 0.41 }),
  model('m4a_volume', { rmse: 0.35 }, 0.52),
  model('m4b_price', { rmse: 0.63 }, 0.59),
]

const clusters: CoinCluster[] = [
  { symbol: 'BTCUSDT', cluster: 'stable', return_std_pct: 0.1, avg_quote_volume: 1_000_000, spikes_per_day: 2 },
]

const closed = makeBar({
  window_start_ms: T0,
  up_prob_15m: 0.58,
  anomaly_score: 0.91,
  volume_forecast: 90_000,
  volume_forecast_low: 70_000,
  volume_forecast_high: 110_000,
  volume_vs_forecast: 3.2,
  price_forecast_15m: 101.25,
  price_forecast_15m_rmse: 0.44,
})
// Nến đang chạy đứng sau: thẻ phải bỏ qua nó.
const running = makeBar({ window_start_ms: T0 + MINUTE_MS, closed: false, volume_z: null })

beforeEach(() => {
  feed.getBars.mockImplementation(async (_symbol, _period, options) =>
    [closed, running]
      .filter((bar) => options?.before === undefined || bar.window_start_ms < options.before)
      .slice(-(options?.limit ?? 2)),
  )
})

const page = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
const show = () => render(<ModelCard symbol="BTCUSDT" closedMs={T0} />)

describe('ModelCard', () => {
  beforeEach(() => {
    feed.getModels.mockImplementation(async () => models)
    feed.getClusters.mockImplementation(async () => clusters)
  })

  test('hiện kết quả mô hình của nến đã đóng gần nhất và cụm của cặp', async () => {
    show()
    await screen.findByText(/Ổn định/)
    await screen.findByText(/101,25/)
    expect(page()).toContain('58%')
    expect(page()).toContain('0,91')
    expect(page()).toMatch(/3,2/)
    expect(page()).toContain('0,44')
  })

  test('mỗi kết quả đi kèm chỉ số kiểm tra, ngày huấn luyện, cách đoán đơn giản và lời nhắc', async () => {
    show()
    await screen.findByText(/101,25/)
    await screen.findAllByText(new RegExp(dayTime(TRAINED).slice(0, 5)))
    expect(page()).toMatch(/0,83|83%/)
    expect(page()).toMatch(/54%|0,54|0,57|57%/)
    for (const value of ['0,35', '0,52', '0,63', '0,59']) expect(page()).toContain(value)
    expect(page()).toMatch(/Không phải khuyến nghị đầu tư/i)
  })

  test('tải lỗi thì có Thử lại và tải lại được', async () => {
    feed.getModels.mockReset()
    feed.getModels.mockRejectedValueOnce(new Error('hỏng'))
    feed.getModels.mockImplementation(async () => models)
    show()
    await userEvent.click(await screen.findByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText(/101,25/)).toBeTruthy()
  })
})

describe('ModelCard khi chưa có mô hình (AT-09)', () => {
  test('ghi chưa có mô hình và không hiện số nào', async () => {
    feed.getBars.mockImplementation(async () => [makeBar({ window_start_ms: T0 })])
    show()
    expect(await screen.findByText(/Chưa có mô hình/)).toBeTruthy()
    expect(page()).not.toMatch(/%|\d,\d/)
  })
})
