// Biểu đồ nến của W-CHT-01, bọc KLineCharts. Mọi dữ liệu lấy qua feed; component không tự tính chỉ số nghiệp vụ.
import { dispose, init, registerIndicator, registerLocale, type Chart, type KLineData, type Period as KPeriod } from 'klinecharts'
import { useEffect, useRef, useState } from 'react'
import { StateNote } from '@/components/parts'
import { feed } from '@/lib/feed'
import { num } from '@/lib/format'
import { MINUTE_MS, PERIOD_MINUTES, type Alert, type Bar, type Period } from '@/lib/types'
import { INDICATORS, type IndicatorConfig } from './indicators'

const PAGE = 1500
const ALERT_GROUP = 'alerts'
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
  return {
    timestamp: bar.window_start_ms,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.quote_volume,
    turnover: bar.quote_volume,
    taker_buy_ratio: bar.taker_buy_ratio,
  }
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

function applyIndicators(chart: Chart, config: IndicatorConfig): void {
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
    }
  }
}

export interface KChartProps {
  symbol: string
  pricePrecision: number
  period: Period
  indicators: IndicatorConfig
  /** Cảnh báo VOLUME_SPIKE của cặp này; mỗi cảnh báo thành một điểm đánh dấu trên nến của nó. */
  alerts: Alert[]
  /** Thời điểm cần đưa vào giữa màn, ví dụ khi mở từ một cảnh báo. */
  focusMs: number | null
  onSelectTime: (windowStartMs: number) => void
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
    chart.setDataLoader({
      getBars: ({ type, timestamp, symbol, period, callback }) => {
        // Nguồn dữ liệu chỉ có lịch sử về phía trước mốc `timestamp`; phía sau đã có luồng trực tiếp.
        if (type !== 'init' && type !== 'forward') return callback([], false)
        if (type === 'init') setState('loading')
        feed.getBars(symbol.ticker, toPeriod(period), { before: timestamp ?? undefined, limit: PAGE }).then(
          (bars) => {
            callback(bars.map(toKLine), { forward: bars.length === PAGE, backward: false })
            if (type === 'init') {
              setState(bars.length ? 'ready' : 'empty')
              setLoaded((n) => n + 1)
            }
          },
          () => {
            callback([], false)
            if (type === 'init') setState('error')
          },
        )
      },
      subscribeBar: ({ symbol, period, callback }) => {
        unsubscribe = feed.onBar(symbol.ticker, toPeriod(period), (bar) => callback(toKLine(bar)))
      },
      unsubscribeBar: () => unsubscribe(),
    })

    chart.subscribeAction('onCandleBarClick', (data) => {
      const timestamp = (data as { data?: { current?: KLineData } } | undefined)?.data?.current?.timestamp
      if (typeof timestamp === 'number') latest.current.onSelectTime(timestamp)
    })

    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(host.current!)
    return () => {
      observer.disconnect()
      unsubscribe()
      dispose(chart)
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
    if (chartRef.current) applyIndicators(chartRef.current, props.indicators)
  }, [props.indicators])

  // Vẽ lại điểm đánh dấu khi dữ liệu nến vừa tải xong hoặc danh sách cảnh báo đổi.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || state !== 'ready') return
    chart.removeOverlay({ groupId: ALERT_GROUP })
    const span = PERIOD_MINUTES[props.period] * MINUTE_MS
    const highs = new Map(chart.getDataList().map((bar) => [bar.timestamp, bar.high]))
    chart.createOverlay(
      props.alerts.flatMap((alert) => {
        const timestamp = Math.floor(alert.event_time_ms / span) * span
        const high = highs.get(timestamp)
        if (high === undefined) return []
        // Mức độ có màu riêng, không dùng lại xanh và đỏ của giá (đặc tả 3.1).
        const color = alert.severity === 'high' ? '#f87171' : '#fbbf24'
        return {
          name: 'simpleAnnotation',
          groupId: ALERT_GROUP,
          lock: true,
          points: [{ timestamp, value: high }],
          extendData: `z = ${num(alert.metrics.volume_z, 1)}`,
          styles: { line: { color }, polygon: { color }, text: { color: '#09090b', backgroundColor: color, family: MONO, size: 10 } },
        }
      }),
    )
  }, [props.alerts, props.period, state, loaded])

  useEffect(() => {
    if (state === 'ready' && props.focusMs !== null) chartRef.current?.scrollToTimestamp(props.focusMs + 20 * PERIOD_MINUTES[props.period] * MINUTE_MS)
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
