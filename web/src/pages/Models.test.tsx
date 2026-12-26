// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dayTime } from '@/lib/format'
import type { ModelInfo } from '@/lib/types'
import { Models } from '@/pages/Models'
import { T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const M1 = 'M1 · Phát hiện bất thường'
const M2 = 'M2 · Giá tăng hay giảm sau 15 phút'
const M3 = 'M3 · Phân cụm coin theo biến động'
const M4A = 'M4a · Dự báo khối lượng'
const M4B = 'M4b · Dự báo giá'
const TITLES = [M1, M2, M3, M4A, M4B]
const WORSE = 'Mô hình chưa tốt hơn cách đoán đơn giản.'

const trained = (i: number) => T0 - i * 90_000_000
const model = (i: number, id: ModelInfo['id'], metrics: ModelInfo['metrics'], baseline_rmse: number | null = null): ModelInfo => ({
  id,
  version: `ban-${id}`,
  trained_at_ms: trained(i),
  metrics,
  baseline_rmse,
})
const MODELS = [
  model(1, 'm1_anomaly', { auc: 0.87 }),
  model(2, 'm2_up_15m', { auc: 0.73, accuracy: 0.64 }),
  model(3, 'm3_clusters', { silhouette: 0.41 }),
  model(4, 'm4a_volume', { rmse: 0.42 }, 0.55),
  model(5, 'm4b_price', { rmse: 0.68 }, 0.51),
]

/** Chữ của thẻ mang tiêu đề `title`: tổ tiên lớn nhất của tiêu đề mà chưa chứa tiêu đề của thẻ khác. */
function card(title: string): string {
  let node: HTMLElement = screen.getByText(title)
  const others = TITLES.filter((other) => other !== title)
  while (node.parentElement && !others.some((other) => node.parentElement!.textContent!.includes(other))) {
    node = node.parentElement
  }
  return node.textContent!
}

const loaded = () => waitFor(() => expect(card(M4B)).toContain('ban-m4b_price'))

beforeEach(() => {
  resetFeed()
  feed.getModels.mockResolvedValue(MODELS)
})

describe('màn mô hình', () => {
  it('năm thẻ có số đo, phiên bản và ngày huấn luyện', async () => {
    render(<Models />)
    await loaded()
    const expected = [
      [M1, /0,87/],
      [M2, /0,73/],
      [M2, /0,64|64(,0+)?%/],
      [M3, /0,41/],
      [M4A, /0,42/],
      [M4B, /0,68/],
    ] as const
    for (const [title, metric] of expected) expect(card(title)).toMatch(metric)
    TITLES.forEach((title, i) => {
      expect(card(title)).toContain(`ban-${MODELS[i].id}`)
      expect(card(title)).toContain(`Huấn luyện ${dayTime(trained(i + 1))}`)
    })
  })

  it('AT-13: M4a, M4b đặt sai số cạnh cách đoán đơn giản, chỉ báo khi chưa tốt hơn', async () => {
    render(<Models />)
    await loaded()
    expect(card(M4A).toLowerCase()).toContain('bằng nến trước')
    expect(card(M4A)).toMatch(/0,55/)
    expect(card(M4A)).not.toContain(WORSE)
    expect(card(M4B).toLowerCase()).toContain('giá không đổi')
    expect(card(M4B)).toMatch(/0,51/)
    expect(card(M4B)).toContain(WORSE)
  })

  it('sai số bằng cách đoán đơn giản cũng là chưa tốt hơn', async () => {
    feed.getModels.mockResolvedValue([...MODELS.slice(0, 3), model(4, 'm4a_volume', { rmse: 0.55 }, 0.55), MODELS[4]])
    render(<Models />)
    await loaded()
    expect(card(M4A)).toContain(WORSE)
  })

  it('ghi rõ không phải khuyến nghị đầu tư', async () => {
    render(<Models />)
    await loaded()
    expect(document.body.textContent).toContain('Kết quả mô hình không phải khuyến nghị đầu tư.')
  })

  it('bảng cụm liệt kê từng cặp với cụm và ba đầu vào', async () => {
    feed.getClusters.mockResolvedValue([
      { symbol: 'BTCUSDT', cluster: 'stable', return_std_pct: 0.42, avg_quote_volume: 1_500_000, spikes_per_day: 2.5 },
      { symbol: 'ETHUSDT', cluster: 'medium', return_std_pct: 0.63, avg_quote_volume: 700_000, spikes_per_day: 3.5 },
      { symbol: 'SOLUSDT', cluster: 'volatile', return_std_pct: 0.91, avg_quote_volume: 300_000, spikes_per_day: 6.5 },
    ])
    render(<Models />)
    const btc = await screen.findByRole('row', { name: /BTCUSDT/ })
    expect(btc.textContent).toContain('Ổn định')
    expect(btc.textContent).toMatch(/0,42/)
    expect(btc.textContent).toMatch(/1,50?\s*triệu|1\.500\.000/)
    expect(btc.textContent).toMatch(/2,5/)
    expect(screen.getByRole('row', { name: /ETHUSDT/ }).textContent).toContain('Trung bình')
    expect(screen.getByRole('row', { name: /SOLUSDT/ }).textContent).toContain('Biến động mạnh')
  })

  it('AT-09: chưa có mô hình thì vẫn đủ năm thẻ, không có số nào', async () => {
    feed.getModels.mockResolvedValue([])
    render(<Models />)
    await waitFor(() => expect(card(M4B)).toContain('Chưa có mô hình'))
    for (const title of TITLES) {
      const body = card(title).replace(title, '')
      expect(body).toContain('Chưa có mô hình')
      expect(body).not.toMatch(/\d[,.]\d|%|Huấn luyện/)
    }
  })

  it('mô hình nào thiếu thì chỉ thẻ đó báo chưa có', async () => {
    feed.getModels.mockResolvedValue([MODELS[0]])
    render(<Models />)
    await waitFor(() => expect(card(M1)).toMatch(/0,87/))
    expect(card(M1)).not.toContain('Chưa có mô hình')
    for (const title of [M2, M3, M4A, M4B]) expect(card(title)).toContain('Chưa có mô hình')
  })

  it('đang tải thì nói đang tải, chưa kết luận là không có mô hình', () => {
    feed.getModels.mockImplementation(() => new Promise(() => {}))
    render(<Models />)
    expect(screen.getAllByText(/Đang tải/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Chưa có mô hình/)).toBeNull()
  })

  it('không tải được thì "Thử lại" tải lại', async () => {
    feed.getModels.mockRejectedValueOnce(new Error('hỏng'))
    render(<Models />)
    const [retry] = await screen.findAllByRole('button', { name: 'Thử lại' })
    await userEvent.setup().click(retry)
    await loaded()
  })
})
