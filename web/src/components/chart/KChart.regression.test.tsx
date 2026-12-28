// @vitest-environment jsdom
// QA2-3: một trang nến cũ tải hỏng không được biến thành "hết dữ liệu".
import { act, render, screen, waitFor } from '@testing-library/react'
import type { DataLoader, DataLoaderGetBarsParams } from 'klinecharts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSeries } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { defaultIndicatorConfig } from './indicators'
import { KChart } from './KChart'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const captured = vi.hoisted(() => ({ loader: null as unknown }))
// jsdom không có canvas, nên chỉ giữ lại bộ tải dữ liệu mà component đăng ký.
vi.mock('klinecharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('klinecharts')>()),
  init: () => {
    const chart: Record<string, unknown> = { getDataList: () => [] }
    return new Proxy(chart, {
      get: (target, key: string) =>
        key === 'setDataLoader' ? (loader: unknown) => void (captured.loader = loader) : (target[key] ?? (() => {})),
    })
  },
  dispose: () => {},
}))

const bars = makeSeries(1500)

/** Gọi bộ tải như KLineCharts gọi và chờ component xử lý xong. */
async function load(type: DataLoaderGetBarsParams['type'], timestamp: number | null) {
  const callback = vi.fn<DataLoaderGetBarsParams['callback']>()
  await act(async () => {
    await (captured.loader as DataLoader).getBars({
      type,
      timestamp,
      symbol: { ticker: 'BTCUSDT', pricePrecision: 2, volumePrecision: 0 },
      period: { type: 'minute', span: 1 },
      callback,
    })
  })
  return callback
}

/** KLineCharts coi `more` là true, false, hoặc theo từng phía; bỏ trống nghĩa là hết. */
const saysOlderExists = (callback: Awaited<ReturnType<typeof load>>) =>
  callback.mock.calls.some(([, more]) => (typeof more === 'boolean' ? more : more?.forward === true))

beforeEach(() => {
  resetFeed()
  captured.loader = null
  render(
    <KChart
      symbol="BTCUSDT"
      pricePrecision={2}
      period="1m"
      indicators={defaultIndicatorConfig()}
      alerts={[]}
      focusMs={null}
      onSelectTime={() => {}}
      drawings={[]}
      tool={null}
      onDrawingsChange={() => {}}
      onToolDone={() => {}}
    />,
  )
  feed.getBars.mockResolvedValue(bars)
})

describe('tải nến cũ hơn', () => {
  it('trang đầy thì báo còn dữ liệu cũ hơn', async () => {
    await load('init', null)
    const callback = await load('forward', bars[0].window_start_ms)
    await waitFor(() => expect(saysOlderExists(callback)).toBe(true))
  })

  it('tải hỏng thì vẫn báo còn dữ liệu, hoặc hiện lỗi kèm "Thử lại"', async () => {
    await load('init', null)
    feed.getBars.mockRejectedValueOnce(new Error('hỏng'))
    const callback = await load('forward', bars[0].window_start_ms)
    await waitFor(() =>
      expect(
        saysOlderExists(callback) || screen.queryByRole('button', { name: 'Thử lại' }) !== null,
        'biểu đồ bị báo là hết dữ liệu cũ và không có nút "Thử lại"',
      ).toBe(true),
    )
  })
})
