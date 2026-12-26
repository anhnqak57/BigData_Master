// @vitest-environment jsdom
// FM-1: ở chế độ dev, mở biểu đồ tại một sự kiện làm trắng cả trang.
import { act, render, waitFor } from '@testing-library/react'
import type { DataLoader, KLineData } from 'klinecharts'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSeries } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { MINUTE_MS } from '@/lib/types'
import { defaultIndicatorConfig } from './indicators'
import { KChart } from './KChart'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

interface FakeChart {
  data: KLineData[]
  disposed: boolean
  /** Chỉ ghi những lần cuộn không ném lỗi. */
  scrolls: number[]
}

const charts = vi.hoisted(() => [] as unknown[]) as FakeChart[]

// Mỗi biểu đồ giữ dữ liệu riêng và gọi bộ tải như thư viện thật, vì lỗi nằm ở chỗ nhầm biểu đồ này với biểu đồ kia.
vi.mock('klinecharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('klinecharts')>()),
  init: () => {
    const state: FakeChart = { data: [], disposed: false, scrolls: [] }
    charts.push(state)
    let loader: DataLoader | undefined
    let symbol: Parameters<DataLoader['getBars']>[0]['symbol'] | undefined
    let period: Parameters<DataLoader['getBars']>[0]['period'] | undefined

    const reload = () => {
      if (!loader || !symbol || !period) return
      const params = { symbol, period }
      const current = loader
      current.unsubscribeBar?.(params)
      void current.getBars({
        ...params,
        type: 'init',
        timestamp: null,
        callback: (data) => {
          state.data = data
          current.subscribeBar?.({ ...params, callback: () => {} })
        },
      })
    }

    const chart: Record<string, unknown> = {
      setDataLoader: (value: DataLoader) => {
        loader = value
        reload()
      },
      setSymbol: (value: typeof symbol) => {
        symbol = value
        reload()
      },
      setPeriod: (value: typeof period) => {
        period = value
        reload()
      },
      getDataList: () => state.data,
      scrollToTimestamp: (timestamp: number) => {
        // Thư viện thật tìm nhị phân trên danh sách rỗng rồi đọc phần tử không tồn tại.
        if (state.data.length === 0) throw new TypeError("Cannot read properties of undefined (reading 'timestamp')")
        state.scrolls.push(timestamp)
      },
      state,
    }
    return new Proxy(chart, { get: (target, key: string) => target[key] ?? (() => {}) })
  },
  dispose: (chart: { state: FakeChart }) => {
    chart.state.disposed = true
  },
}))

/** Các lượt tải đang chờ, theo thứ tự được gọi. */
const pending: (() => void)[] = []

const bars = makeSeries(100)
const focusMs = bars[50].window_start_ms

const element = (
  <KChart
    symbol="BTCUSDT"
    pricePrecision={2}
    period="1m"
    indicators={defaultIndicatorConfig()}
    alerts={[]}
    focusMs={focusMs}
    onSelectTime={() => {}}
    drawings={[]}
    tool={null}
    onDrawingsChange={() => {}}
    onToolDone={() => {}}
  />
)

/** Biểu đồ còn trên màn hình phải có nến và đã được đưa tới quanh thời điểm cần xem. */
async function expectFocused() {
  // Mỗi lượt tải về trong một `act` riêng để React vẽ lại giữa hai lượt, như trên trình duyệt.
  // Gộp chung thì biểu đồ mới đã có nến trước khi effect chạy, và lỗi bị che mất.
  do {
    await act(async () => pending.shift()?.())
  } while (pending.length > 0)
  await waitFor(() => {
    const live = charts.filter((chart) => !chart.disposed)
    expect(live).toHaveLength(1)
    expect(live[0].data).toHaveLength(bars.length)
    const target = live[0].scrolls.at(-1)
    expect(target).toBeGreaterThanOrEqual(focusMs)
    expect(target).toBeLessThanOrEqual(focusMs + 60 * MINUTE_MS)
  })
}

beforeEach(() => {
  resetFeed()
  charts.length = 0
  pending.length = 0
  feed.getBars.mockImplementation(() => new Promise((resolve) => pending.push(() => resolve(bars))))
})

describe('mở biểu đồ tại một sự kiện', () => {
  it('trong StrictMode không ném lỗi và vẫn đưa biểu đồ tới sự kiện', async () => {
    render(<StrictMode>{element}</StrictMode>)
    await expectFocused()
  })

  it('ngoài StrictMode đưa biểu đồ duy nhất tới sự kiện', async () => {
    render(element)
    await expectFocused()
    expect(charts).toHaveLength(1)
  })
})
