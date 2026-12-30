// Biểu đồ nến của W-CHT-01, bọc KLineCharts. Mọi dữ liệu lấy qua feed; component không tự tính chỉ số nghiệp vụ.
import { dispose, init, registerIndicator, registerLocale, type Chart, type KLineData, type OverlayEvent, type Period as KPeriod } from 'klinecharts'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { StateNote } from '@/components/parts'
import { feed, IS_MOCK } from '@/lib/feed'
import { MINUTE_MS, PERIOD_MINUTES, type Alert, type Bar, type Drawing, type DrawingTool, type Period } from '@/lib/types'
import { fromOverlay, toOverlay } from './drawings'
import { forecastPoints } from './layers'
import { INDICATORS, type IndicatorConfig } from './indicators'
import { alertMarkers } from './markers'

const PAGE = 1500
const ALERT_GROUP = 'alerts'
const FORECAST_GROUP = 'forecast'
const DRAWING_GROUP = 'drawings'
// Hình đang vẽ ở nhóm riêng, để vẽ lại các hình đã lưu không hủy nó.
const PENDING_GROUP = 'drawing-pending'
const UP = '#22c55e'
const DOWN = '#ef4444'
const MUTED = '#a1a1aa'
const GRID = '#27272a99'
const MONO = 'JetBrains Mono Variable, monospace'

const K_PERIOD: Record<Period, KPeriod> = {
  '1m': { type: 'minute', span: 1 },
  '5m': { type: 'minute', span: 5 },
  '15m': { type: 'minute', span: 15 },
  '1h': { type: 'hour', span: 1 },
}

function toPeriod(period: KPeriod): Period {
  return (Object.keys(K_PERIOD) as Period[]).find(
    (key) => K_PERIOD[key].type === period.type && K_PERIOD[key].span === period.span,
  )!
}

// Trục khối lượng dùng quote_volume (USDT) để so được giữa các cặp (đặc tả 8.1).
function toKLine(bar: Bar): KLineData {
  // Giữ cả bản ghi nến để các lớp mô hình trong layers.ts đọc được trường dự báo.
  return { ...bar, timestamp: bar.window_start_ms, volume: bar.quote_volume, turnover: bar.quote_volume }
}

// KLineCharts in số kiểu Anh ("1,234.5"). Đổi sang kiểu Việt, nếu không "317.000" trên trục giá sẽ bị đọc thành 317 nghìn.
function viNumber(value: string | number): string {
  const [whole, fraction] = String(value).split('.')
  return whole.replace(/\B(?=(\d{3})+$)/g, '.') + (fraction === undefined ? '' : `,${fraction}`)
}

registerLocale('vi-VN', {
  time: 'Thời gian: ',
  open: 'Mở: ',
  high: 'Cao: ',
  low: 'Thấp: ',
  close: 'Đóng: ',
  volume: 'KL (USDT): ',
  change: 'Thay đổi: ',
  turnover: 'Giá trị: ',
  second: 'giây',
  minute: 'phút',
  hour: 'giờ',
  day: 'ngày',
  week: 'tuần',
  month: 'tháng',
  year: 'năm',
})

// F5 Áp lực mua bán: tỷ lệ mua chủ động của từng nến, do nguồn dữ liệu cấp sẵn.
registerIndicator<{ tbr: number }>({
  name: 'TBR',
  shortName: 'Tỷ lệ mua chủ động',
  precision: 1,
  minValue: 0,
  maxValue: 100,
  figures: [{ key: 'tbr', title: '% mua: ', type: 'line' }],
  calc: (bars) => bars.map((bar) => ({ tbr: (bar.taker_buy_ratio as number) * 100 })),
})

function applyIndicators(chart: Chart, config: IndicatorConfig, period: Period): void {
  chart.removeIndicator()
  for (const def of INDICATORS) {
    const { on, params } = config[def.name]
    if (!on) continue
    if (def.group === 'main') {
      chart.createIndicator({ name: def.name, calcParams: params, paneId: 'candle_pane' }, true)
    } else {
      const paneId = `pane_${def.name}`
      chart.createIndicator({ name: def.name, calcParams: params, paneId })
      chart.setPaneOptions({ id: paneId, height: 112 })
      // Dự báo chỉ tính cho nến 1 phút.
      if (def.name === 'VOL' && period === '1m') chart.createIndicator({ name: 'VOLF', paneId }, true)
    }
  }
}

// removeOverlay cũng gọi onRemoved, nên phải phân biệt việc tự dọn với người dùng xóa hình.
let redrawing = false

function removeQuietly(chart: Chart, groupId: string): void {
  redrawing = true
  chart.removeOverlay({ groupId })
  redrawing = false
}

function drawingEvents(latest: RefObject<KChartProps>) {
  return {
    onPressedMoveEnd: ({ overlay }: OverlayEvent<unknown>) => {
      const moved = fromOverlay(overlay)
      if (!moved) return
      const { drawings, onDrawingsChange, period } = latest.current
      const step = PERIOD_MINUTES[period] * MINUTE_MS
      const candle = (timestamp: number) => Math.floor(timestamp / step)
      onDrawingsChange(
        drawings.map((drawing) => {
          if (drawing.id !== moved.id) return drawing
          // KLineCharts tính lại thời gian từ chỉ số nến nên đưa về đầu nến; điểm còn ở nến cũ thì giữ mốc đã lưu.
          const points = moved.points.map((point, i) => {
            const before = drawing.points[i]?.timestamp
            return before !== undefined && candle(before) === candle(point.timestamp) ? { ...point, timestamp: before } : point
          })
          return { ...moved, points }
        }),
      )
    },
    onRemoved: ({ overlay }: OverlayEvent<unknown>) => {
      if (redrawing) return
      const { drawings, onDrawingsChange, onToolDone } = latest.current
      // Không có trong danh sách nghĩa là người dùng bỏ hình đang vẽ dở.
      if (drawings.some((drawing) => drawing.id === overlay.id)) onDrawingsChange(drawings.filter((drawing) => drawing.id !== overlay.id))
      else onToolDone()
    },
  }
}

export interface KChartProps {
  symbol: string
  pricePrecision: number
  period: Period
  indicators: IndicatorConfig
  /** Mọi cảnh báo của cặp này; loại nào được đánh dấu do alertMarkers quyết định. */
  alerts: Alert[]
  /** Thời điểm cần đưa vào giữa màn, ví dụ khi mở từ một cảnh báo. */
  focusMs: number | null
  onSelectTime: (windowStartMs: number) => void
  drawings: Drawing[]
  /** Công cụ đang dùng; null là chế độ chọn. */
  tool: DrawingTool | null
  onDrawingsChange: (drawings: Drawing[]) => void
  onToolDone: () => void
}

export function KChart(props: KChartProps) {
  const host = useRef<HTMLDivElement>(null)
  const chartRef = useRef<Chart | null>(null)
  // Callback của KLineCharts được đăng ký một lần; ref giữ props mới nhất cho chúng đọc.
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })
  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [loaded, setLoaded] = useState(0)
  const [closedAt, setClosedAt] = useState(0)
  // Tách khỏi `loaded`: trang cũ về chỉ vẽ lại điểm đánh dấu, không được cuộn lại tới focusMs hay hủy hình đang vẽ.
  const [olderPages, setOlderPages] = useState(0)

  useEffect(() => {
    const chart = init(host.current!, { styles: 'dark', locale: 'vi-VN', thousandsSeparator: { format: viNumber } })!
    chartRef.current = chart
    chart.setStyles({
      grid: { horizontal: { color: GRID }, vertical: { color: GRID } },
      candle: {
        bar: {
          upColor: UP,
          downColor: DOWN,
          noChangeColor: MUTED,
          upBorderColor: UP,
          downBorderColor: DOWN,
          noChangeBorderColor: MUTED,
          upWickColor: UP,
          downWickColor: DOWN,
          noChangeWickColor: MUTED,
        },
        priceMark: { last: { upColor: UP, downColor: DOWN, noChangeColor: MUTED } },
        tooltip: { title: { show: false } },
      },
      indicator: { bars: [{ upColor: `${UP}8c`, downColor: `${DOWN}8c`, noChangeColor: MUTED }] },
      xAxis: { axisLine: { color: '#27272a' }, tickLine: { color: '#27272a' }, tickText: { color: MUTED, family: MONO, size: 10 } },
      yAxis: { axisLine: { color: '#27272a' }, tickLine: { color: '#27272a' }, tickText: { color: MUTED, family: MONO, size: 10 } },
      separator: { color: '#27272a' },
    })

    let unsubscribe = () => {}
    // Lượt tải của biểu đồ đã hủy hoặc của cặp, khung cũ có thể về muộn. KLineCharts không tự bỏ nó, nên phải bỏ ở đây.
    let generation = 0
    chart.setDataLoader({
      getBars: ({ type, timestamp, symbol, period, callback }) => {
        // Nguồn dữ liệu chỉ có lịch sử về phía trước mốc `timestamp`; phía sau đã có luồng trực tiếp.
        if (type !== 'init' && type !== 'forward') return callback([], false)
        if (type === 'init') {
          generation++
          setState('loading')
        }
        const load = generation
        // Giữ 100 nến sau sự kiện làm ngữ cảnh khi mở từ lịch sử.
        const { focusMs } = latest.current
        const limit =
          type === 'init' && focusMs !== null
            ? Math.max(PAGE, Math.ceil((Date.now() - focusMs) / (PERIOD_MINUTES[toPeriod(period)] * MINUTE_MS)) + 100)
            : PAGE
        // Với sự kiện cũ, chỉ lấy cửa sổ quanh sự kiện để giới hạn số nến mỗi yêu cầu.
        const historic = !IS_MOCK && type === 'init' && focusMs !== null && limit > PAGE
        const before = historic ? focusMs + 100 * PERIOD_MINUTES[toPeriod(period)] * MINUTE_MS : timestamp ?? undefined
        const pageSize = IS_MOCK ? limit : PAGE
        feed.getBars(symbol.ticker, toPeriod(period), { before, limit: pageSize }).then(
          (bars) => {
            if (load !== generation) return
            callback(bars.map(toKLine), { forward: bars.length === pageSize, backward: false })
            if (type === 'init') {
              setState(bars.length ? 'ready' : 'empty')
              setLoaded((n) => n + 1)
            } else setOlderPages((n) => n + 1)
          },
          () => {
            if (load !== generation) return
            // Tải hỏng không phải là hết dữ liệu: giữ cờ `forward` để lần kéo sau tải lại trang cũ.
            callback([], { forward: type === 'forward', backward: false })
            if (type === 'init') setState('error')
          },
        )
      },
      subscribeBar: ({ symbol, period, callback }) => {
        unsubscribe = feed.onBar(symbol.ticker, toPeriod(period), (bar) => {
          callback(toKLine(bar))
          if (bar.closed) setClosedAt(bar.window_start_ms)
        })
      },
      unsubscribeBar: () => unsubscribe(),
    })

    chart.subscribeAction('onCandleBarClick', (data) => {
      const timestamp = (data as { data?: { current?: KLineData } } | undefined)?.data?.current?.timestamp
      // Đang vẽ thì cú bấm là đặt điểm, không phải chọn nến.
      if (typeof timestamp === 'number' && !latest.current.tool) latest.current.onSelectTime(timestamp)
    })

    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(host.current!)
    return () => {
      generation++
      observer.disconnect()
      unsubscribe()
      redrawing = true
      dispose(chart)
      redrawing = false
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    chartRef.current?.setSymbol({ ticker: props.symbol, pricePrecision: props.pricePrecision, volumePrecision: 0 })
  }, [props.symbol, props.pricePrecision])

  useEffect(() => {
    chartRef.current?.setPeriod(K_PERIOD[props.period])
  }, [props.period])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    applyIndicators(chart, props.indicators, props.period)
    // Chừa chỗ bên phải cho 15 phút dự báo.
    chart.setOffsetRightDistance(props.period === '1m' ? 160 : 80)
  }, [props.indicators, props.period])

  // Vẽ lại điểm đánh dấu khi dữ liệu nến vừa tải xong hoặc danh sách cảnh báo đổi.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || state !== 'ready') return
    chart.removeOverlay({ groupId: ALERT_GROUP })
    const bars = new Map(chart.getDataList().map((bar) => [bar.timestamp, bar]))
    chart.createOverlay(
      alertMarkers(props.alerts, bars, props.period).map(({ alert_type, timestamp, value, text, color }) => ({
        groupId: ALERT_GROUP,
        lock: true,
        points: [{ timestamp, value }],
        ...(alert_type === 'VOLUME_SPIKE'
          ? {
              name: 'simpleAnnotation',
              extendData: text,
              styles: { line: { color }, polygon: { color }, text: { color: '#09090b', backgroundColor: color, family: MONO, size: 10 } },
            }
          : { name: alert_type === 'WHALE' ? 'whaleMarker' : 'mlMarker', extendData: { text, color } }),
      })),
    )
  }, [props.alerts, props.period, state, loaded, olderPages])

  // Nón dự báo xuất phát từ nến đã đóng gần nhất, nên vẽ lại mỗi khi có nến đóng.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || state !== 'ready') return
    chart.removeOverlay({ groupId: FORECAST_GROUP })
    if (props.period !== '1m') return
    const last = chart.getDataList().findLast((bar) => bar.closed)
    const forecast = last && forecastPoints(last as unknown as Bar)
    if (!forecast) return
    const { from, to, low, high } = forecast
    chart.createOverlay({
      name: 'forecast',
      groupId: FORECAST_GROUP,
      lock: true,
      points: [from, to, { timestamp: to.timestamp, value: low }, { timestamp: to.timestamp, value: high }],
    })
  }, [props.period, state, loaded, closedAt])

  // Dọn hình đang vẽ (effect dưới) chạy trước khi vẽ lại danh sách đã lưu, nên hình vừa vẽ xong giữ được id.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || state !== 'ready') return
    removeQuietly(chart, DRAWING_GROUP)
    chart.createOverlay(
      props.drawings.map((drawing) => ({ ...toOverlay(drawing), groupId: DRAWING_GROUP, paneId: 'candle_pane', ...drawingEvents(latest) })),
    )
  }, [props.drawings, state])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !props.tool || state !== 'ready') return
    chart.createOverlay({
      name: props.tool,
      groupId: PENDING_GROUP,
      paneId: 'candle_pane',
      ...drawingEvents(latest),
      onDrawEnd: ({ overlay }) => {
        const { drawings, onDrawingsChange, onToolDone } = latest.current
        // KLineCharts cho bấm sang khung phụ; giá trị ở đó không phải giá nên bỏ hình.
        const drawn = overlay.paneId === 'candle_pane' ? fromOverlay(overlay) : null
        if (drawn) onDrawingsChange([...drawings, drawn])
        onToolDone()
      },
    })
    return () => {
      // Khi rời màn, biểu đồ đã bị hủy trước.
      if (chartRef.current) removeQuietly(chartRef.current, PENDING_GROUP)
    }
  }, [props.tool, state, loaded])

  useEffect(() => {
    const chart = chartRef.current
    // Trạng thái `ready` có thể là của lượt tải trước; KLineCharts ném lỗi khi cuộn trên danh sách rỗng.
    if (state !== 'ready' || props.focusMs === null || !chart?.getDataList().length) return
    chart.scrollToTimestamp(props.focusMs + 20 * PERIOD_MINUTES[props.period] * MINUTE_MS)
  }, [props.focusMs, props.period, state, loaded])

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={host} className="absolute inset-0" aria-label={`Biểu đồ nến ${props.symbol}, khung ${props.period}`} role="img" />
      {state !== 'ready' && (
        <StateNote className="absolute inset-0 bg-card">
          {state === 'loading' && 'Đang tải nến…'}
          {state === 'empty' && 'Chưa có nến nào cho cặp này.'}
          {state === 'error' && 'Không tải được nến. Đổi khung thời gian hoặc cặp để thử lại.'}
        </StateNote>
      )}
    </div>
  )
}
