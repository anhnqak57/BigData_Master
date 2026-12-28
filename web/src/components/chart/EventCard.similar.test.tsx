// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { signedPct } from '@/lib/format'
import { MINUTE_MS, type Alert, type Horizon, type ReturnDistribution } from '@/lib/types'
import { makeBar, T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { EventCard } from './EventCard'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const AT = T0 - 10 * MINUTE_MS

const alert: Alert = {
  alert_id: `VOLUME_SPIKE|BTCUSDT|${AT}`,
  alert_type: 'VOLUME_SPIKE',
  symbol: 'BTCUSDT',
  event_time_ms: AT,
  severity: 'medium',
  direction: 'buy',
  kind: 'large_orders',
  metrics: { volume_z: 4 },
}

function similar(count: number): ReturnDistribution[] {
  const means: [Horizon, number][] = [
    [5, -0.2],
    [15, 0.4],
    [60, 1.2],
  ]
  return means.map(([horizon, mean]) => ({
    horizon,
    count,
    mean_pct: count ? mean : null,
    up_ratio: count ? 0.5 : null,
    bins: [],
  }))
}

const serveBar = (anomaly_score: number | null) =>
  feed.getBars.mockImplementation(async () => [makeBar({ window_start_ms: AT, volume_z: 4, anomaly_score })])
const serveSimilar = (count: number) => feed.getSimilarSpikes.mockImplementation(async () => similar(count))

beforeEach(() => {
  resetFeed()
  serveBar(0.91)
  serveSimilar(12)
})

const show = (event: Alert | undefined = alert) =>
  render(
    <MemoryRouter>
      <EventCard symbol="BTCUSDT" selectedMs={AT} alert={event} closedMs={T0} />
    </MemoryRouter>,
  )
const page = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
const sentence = (count: number) => `Đột biến tương tự trước đây (${count} lần): sau 15 phút giá trung bình ${signedPct(0.4, 1)}`

describe('EventCard: các đột biến tương tự', () => {
  test('hỏi đúng cặp, hướng, kiểu và chỉ tính trước sự kiện', async () => {
    show()
    await waitFor(() =>
      expect(feed.getSimilarSpikes).toHaveBeenCalledWith({
        symbol: 'BTCUSDT',
        direction: 'buy',
        kind: 'large_orders',
        before_ms: AT,
      }),
    )
  })

  test('nêu số lần và giá trung bình sau 15, 5 và 60 phút', async () => {
    show()
    await waitFor(() => expect(page()).toContain(sentence(12)))
    expect(page()).toMatch(new RegExp(`(?<!\\d)5 phút[^%]*${signedPct(-0.2, 1)}`))
    expect(page()).toMatch(new RegExp(`60 phút[^%]*\\${signedPct(1.2, 1)}`))
    expect(page()).not.toContain('ít dữ liệu')
  })

  test.each([
    [4, true],
    [5, false],
  ])('%d lần thì cảnh báo ít dữ liệu: %s', async (count, few) => {
    serveSimilar(count)
    show()
    await waitFor(() => expect(page()).toContain(sentence(count)))
    expect(page().includes('ít dữ liệu')).toBe(few)
  })

  test('chưa từng có lần tương tự thì nói rõ', async () => {
    serveSimilar(0)
    show()
    await waitFor(() => expect(page()).toMatch(/(chưa|không) có[^.]*tương tự|tương tự[^.]*(chưa|không) có/i))
    expect(feed.getSimilarSpikes).toHaveBeenCalled()
    expect(page()).not.toContain('Chưa có thống kê')
    expect(page()).not.toMatch(/NaN|null/)
  })

  test('tải lỗi thì có Thử lại, phần chỉ số vẫn hiện', async () => {
    feed.getSimilarSpikes.mockReset()
    feed.getSimilarSpikes.mockRejectedValueOnce(new Error('hỏng'))
    feed.getSimilarSpikes.mockImplementation(async () => similar(12))
    show()
    const retry = await screen.findByRole('button', { name: 'Thử lại' })
    expect(page()).toContain('Z-score khối lượng')
    await userEvent.click(retry)
    await waitFor(() => expect(page()).toContain(sentence(12)))
  })

  test('nến không có đột biến thì không hỏi thống kê', async () => {
    render(
      <MemoryRouter>
        <EventCard symbol="BTCUSDT" selectedMs={AT} alert={undefined} closedMs={T0} />
      </MemoryRouter>,
    )
    await screen.findByText('Không có cảnh báo')
    expect(feed.getSimilarSpikes).not.toHaveBeenCalled()
    expect(page()).not.toContain('Đột biến tương tự trước đây (')
  })
})

describe('EventCard: điểm bất thường M1', () => {
  test('có mô hình thì hiện điểm', async () => {
    show()
    expect(await screen.findByText('Điểm bất thường (M1)')).toBeTruthy()
    expect(page()).toContain('0,91')
  })

  test('chưa có mô hình thì ghi rõ, không hiện số', async () => {
    serveBar(null)
    show()
    expect(await screen.findByText('Điểm bất thường (M1)')).toBeTruthy()
    expect(page()).toMatch(/Điểm bất thường \(M1\)\s*chưa có mô hình/i)
  })
})
