// @vitest-environment jsdom
// Lỗi mức thấp của biểu đồ nến: QA1-6 (đánh dấu trên trang nến cũ) và QA2-13 (kéo hình làm lệch mốc thời gian).
import { act, render, waitFor } from '@testing-library/react'
import type { DataLoader, DataLoaderGetBarsParams, KLineData, Overlay, OverlayCreate, OverlayEvent } from 'klinecharts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSeries, T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { MINUTE_MS, type Alert, type Drawing, type Period } from '@/lib/types'
import { defaultIndicatorConfig } from './indicators'
import { KChart, type KChartProps } from './KChart'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const fake = vi.hoisted(() => ({ loader: null as unknown, data: [] as unknown[], overlays: [] as unknown[] }))
const data = () => fake.data as KLineData[]
/** Các overlay đang còn trên biểu đồ. */
const overlays = () => fake.overlays as OverlayCreate[]

// jsdom không có canvas: giữ dữ liệu nến và danh sách overlay như thư viện thật để quan sát kết quả.
vi.mock('klinecharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('klinecharts')>()),
  init: () => {
    const actions = new Map<string, () => void>()
    let symbol: DataLoaderGetBarsParams['symbol'] | undefined
    let period: DataLoaderGetBarsParams['period'] | undefined
    const load = () => {
      const loader = fake.loader as DataLoader | null
      if (!loader || !symbol || !period) return
      void loader.getBars({
        symbol,
        period,
        type: 'init',
        timestamp: null,
        callback: (bars) => {
          fake.data = bars
          actions.get('onVisibleRangeChange')?.()
        },
      })
    }
    const matches = (filter: Partial<OverlayCreate> | undefined, overlay: OverlayCreate) =>
      Object.entries(filter ?? {}).every(([key, value]) => overlay[key as keyof OverlayCreate] === value)
    const chart: Record<string, unknown> = {
      setDataLoader: (value: DataLoader) => {
        fake.loader = value
      },
      setSymbol: (value: typeof symbol) => {
        symbol = value
        load()
      },
      setPeriod: (value: typeof period) => {
        period = value
        load()
      },
      getSymbol: () => symbol,
      getPeriod: () => period,
      getDataList: () => fake.data,
      subscribeAction: (type: string, callback: () => void) => actions.set(type, callback),
      createOverlay: (value: OverlayCreate | OverlayCreate[]) => {
        fake.overlays.push(...[value].flat())
      },
      removeOverlay: (filter?: Partial<OverlayCreate>) => {
        fake.overlays = overlays().filter((overlay) => !matches(filter, overlay))
      },
      getOverlays: (filter?: Partial<OverlayCreate>) => overlays().filter((overlay) => matches(filter, overlay)),
    }
    return new Proxy(chart, { get: (target, key: string) => target[key] ?? (() => {}) })
  },
  dispose: () => {},
}))

const element = (patch: Partial<KChartProps>) => (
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
    {...patch}
  />
)

beforeEach(() => {
  resetFeed()
  fake.loader = null
  fake.data = []
  fake.overlays = []
})

describe('QA1-6: đánh dấu trên trang nến cũ hơn', () => {
  const page = makeSeries(1500)
  const older = makeSeries(1500, { window_start_ms: T0 - 1500 * MINUTE_MS })
  const inPage = page[700].window_start_ms
  const inOlder = older[700].window_start_ms
  const spike = (at: number): Alert => ({
    alert_id: `VOLUME_SPIKE|BTCUSDT|${at}`,
    alert_type: 'VOLUME_SPIKE',
    symbol: 'BTCUSDT',
    event_time_ms: at,
    severity: 'high',
    direction: 'buy',
    kind: 'crowd',
    metrics: { volume_z: 6.2 },
  })
  const alerts = [spike(inPage), spike(inOlder)]
  const markersAt = (at: number) => overlays().filter((overlay) => overlay.points?.[0]?.timestamp === at).length

  async function open() {
    feed.getBars.mockResolvedValue(page)
    render(element({ alerts }))
    await waitFor(() => expect(markersAt(inPage)).toBe(1))
  }

  /** Kéo về trước: thư viện gọi bộ tải rồi nối trang cũ vào đầu danh sách. */
  async function scrollBack() {
    await act(async () => {
      await (fake.loader as DataLoader).getBars({
        type: 'forward',
        timestamp: data()[0].timestamp,
        symbol: { ticker: 'BTCUSDT', pricePrecision: 2, volumePrecision: 0 },
        period: { type: 'minute', span: 1 },
        callback: (bars) => {
          fake.data = [...bars, ...data()]
        },
      })
    })
  }

  it('trang cũ tải xong thì cảnh báo trên nến của nó được đánh dấu', async () => {
    await open()
    expect(markersAt(inOlder)).toBe(0)
    feed.getBars.mockResolvedValue(older)
    await scrollBack()
    expect(data()).toHaveLength(3000)
    await waitFor(() => expect(markersAt(inOlder)).toBe(1))
    expect(markersAt(inPage)).toBe(1)
  })

  it('trang cũ tải hỏng thì các đánh dấu đang có giữ nguyên', async () => {
    await open()
    feed.getBars.mockRejectedValue(new Error('hỏng'))
    await scrollBack()
    expect(markersAt(inPage)).toBe(1)
  })
})

describe('QA2-13: kéo hình ở khung gộp', () => {
  const HOUR = 60 * MINUTE_MS
  const bars = makeSeries(24).map((bar, i) => ({ ...bar, window_start_ms: T0 + i * HOUR }))
  // Vẽ ở khung 1m nên hai đầu nằm giữa nến 1 giờ: phút 45 và phút 20.
  const zone: Drawing = {
    id: 'z1',
    tool: 'zone',
    points: [
      { timestamp: T0 + 5 * HOUR + 45 * MINUTE_MS, value: 101 },
      { timestamp: T0 + 7 * HOUR + 20 * MINUTE_MS, value: 100 },
    ],
  }
  const [a, b] = zone.points
  const hourOf = (timestamp: number) => Math.floor((timestamp - T0) / HOUR)
  const moved = (timestamp: number, value: number) => ({ timestamp, value, dataIndex: hourOf(timestamp) })

  /** Kéo hình đã lưu: báo bắt đầu với điểm cũ, rồi báo kết thúc với điểm thư viện tính lại. */
  async function drag(to: { timestamp: number; value: number; dataIndex: number }[], period: Period = '1h') {
    const saved = vi.fn<KChartProps['onDrawingsChange']>()
    feed.getBars.mockResolvedValue(bars)
    render(element({ period, drawings: [zone], onDrawingsChange: saved }))
    await waitFor(() => expect(overlays().some((overlay) => overlay.id === zone.id)).toBe(true))
    const created = overlays().find((overlay) => overlay.id === zone.id)!
    const event = (points: unknown) => ({ overlay: { ...created, points } }) as unknown as OverlayEvent<unknown>
    act(() => {
      created.onPressedMoveStart?.(event(zone.points.map((point) => ({ ...point }))))
      created.onPressedMoveEnd?.(event(to))
    })
    expect(saved).toHaveBeenCalled()
    const drawing = saved.mock.lastCall![0].find((item) => item.id === zone.id)!
    expect(drawing.tool).toBe('zone')
    return drawing.points as Overlay['points']
  }

  it('chỉ đổi giá thì giữ nguyên mốc thời gian đã lưu', async () => {
    // Thư viện tính lại thời gian từ chỉ số nến, nên cả hai đầu bị đưa về đầu giờ.
    const points = await drag([moved(T0 + 5 * HOUR, 103), moved(T0 + 7 * HOUR, 102)])
    expect(points).toEqual([
      { timestamp: a.timestamp, value: 103 },
      { timestamp: b.timestamp, value: 102 },
    ])
  })

  it('kéo sang hai nến thì lưu ở nến mới', async () => {
    const points = await drag([moved(T0 + 7 * HOUR, a.value), moved(T0 + 9 * HOUR, b.value)])
    expect(points.map((point) => hourOf(point.timestamp!))).toEqual([7, 9])
  })

  it('kéo một đầu sang nến khác thì đầu kia đứng yên', async () => {
    const points = await drag([{ ...a, dataIndex: 5 }, moved(T0 + 10 * HOUR, 105)])
    expect(points[0]).toEqual(a)
    expect(hourOf(points[1].timestamp!)).toBe(10)
    expect(points[1].value).toBe(105)
  })
})
