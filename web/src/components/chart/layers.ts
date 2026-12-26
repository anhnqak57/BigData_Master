// Các lớp kết quả mô hình và cá voi trên biểu đồ nến: hình đánh dấu, nón giá dự báo, dải khối lượng dự kiến.
import { registerIndicator, registerOverlay, type IndicatorTooltipData, type KLineData, type OverlayFigure } from 'klinecharts'
import { MINUTE_MS, type Bar } from '@/lib/types'

export const FORECAST_COLOR = '#f59e0b'
export const BAND_COLOR = '#a1a1aa'
const MONO = 'JetBrains Mono Variable, monospace'

export function forecastPoints(
  bar: Pick<Bar, 'window_start_ms' | 'close' | 'price_forecast_15m' | 'price_forecast_15m_rmse'>,
) {
  const { window_start_ms, close, price_forecast_15m: price, price_forecast_15m_rmse: rmse } = bar
  if (price === null || rmse === null) return null
  return {
    from: { timestamp: window_start_ms, value: close },
    to: { timestamp: window_start_ms + 15 * MINUTE_MS, value: price },
    low: price - rmse,
    high: price + rmse,
  }
}

function label(x: number, y: number, text: string, color: string, baseline: 'top' | 'bottom'): OverlayFigure {
  return {
    type: 'text',
    attrs: { x, y, text, align: 'center', baseline },
    styles: { color, backgroundColor: 'transparent', borderColor: 'transparent', family: MONO, size: 10 },
    ignoreEvent: true,
  }
}

// Mỗi loại một hình để phân biệt được mà không cần màu: đột biến là mũi tên (simpleAnnotation),
// bất thường là hình thoi dưới đáy nến, cá voi là hình tròn tại giá khớp.
registerOverlay<{ text: string; color: string }>({
  name: 'mlMarker',
  totalStep: 2,
  createPointFigures: ({ coordinates: [{ x, y }], overlay: { extendData } }) => [
    {
      type: 'polygon',
      attrs: { coordinates: [{ x, y: y + 6 }, { x: x + 5, y: y + 11 }, { x, y: y + 16 }, { x: x - 5, y: y + 11 }] },
      styles: { color: extendData.color },
      ignoreEvent: true,
    },
    label(x, y + 18, extendData.text, extendData.color, 'top'),
  ],
})

registerOverlay<{ text: string; color: string }>({
  name: 'whaleMarker',
  totalStep: 2,
  createPointFigures: ({ coordinates: [{ x, y }], overlay: { extendData } }) => [
    { type: 'circle', attrs: { x, y, r: 5 }, styles: { style: 'stroke_fill', color: extendData.color, borderColor: '#fafafa' }, ignoreEvent: true },
    label(x, y - 8, extendData.text, extendData.color, 'bottom'),
  ],
})

/** Điểm theo thứ tự: nến cuối đã đóng, giá dự báo, cạnh dưới và cạnh trên của nón. */
registerOverlay({
  name: 'forecast',
  totalStep: 5,
  createPointFigures: ({ coordinates }) => {
    const [from, to, low, high] = coordinates
    if (!high) return []
    return [
      { type: 'polygon', attrs: { coordinates: [from, high, low] }, styles: { color: `${FORECAST_COLOR}26` }, ignoreEvent: true },
      { type: 'line', attrs: { coordinates: [from, to] }, styles: { style: 'dashed', color: FORECAST_COLOR }, ignoreEvent: true },
      label(to.x, high.y - 4, 'Dự báo', BAND_COLOR, 'bottom'),
    ]
  },
})

type Band = { low?: number; mid?: number; high?: number }

registerIndicator<Band>({
  name: 'VOLF',
  shortName: 'Khối lượng dự kiến',
  precision: 0,
  figures: [
    { key: 'low', title: 'Thấp: ', type: 'line' },
    { key: 'mid', title: 'Dự kiến: ', type: 'line' },
    { key: 'high', title: 'Cao: ', type: 'line' },
  ],
  styles: { lines: [BAND_COLOR, BAND_COLOR, BAND_COLOR].map((color, i) => ({ color: `${color}${i === 1 ? '' : '66'}`, style: i === 1 ? 'dashed' : 'solid', size: 1, dashedValue: [3, 3], smooth: false })) },
  // Nến chưa có dự báo thì bỏ trống để đường bị ngắt, không kéo về 0.
  calc: (bars: KLineData[]) =>
    bars.map((bar) => {
      const { volume_forecast_low: low, volume_forecast: mid, volume_forecast_high: high } = bar as unknown as Bar
      return low === null || mid === null || high === null ? {} : { low, mid, high }
    }),
  // Không trả legends thì KLineCharts tự in "n/a" cho nến chưa có dự báo.
  createTooltipDataSource: ({ indicator, crosshair }) =>
    (indicator.result[crosshair.dataIndex!]?.mid === undefined ? { legends: [] } : {}) as Partial<IndicatorTooltipData> as IndicatorTooltipData,
  // Tô nền giữa hai cạnh; trả false để KLineCharts vẫn vẽ ba đường.
  draw: ({ ctx, chart, indicator, xAxis, yAxis }) => {
    const { from, to } = chart.getVisibleRange()
    ctx.fillStyle = `${BAND_COLOR}26`
    for (let i = Math.max(from, 1); i < to; i++) {
      const a = indicator.result[i - 1]
      const b = indicator.result[i]
      if (a?.low === undefined || b?.low === undefined) continue
      const [x1, x2] = [xAxis.convertToPixel(i - 1), xAxis.convertToPixel(i)]
      ctx.beginPath()
      ctx.moveTo(x1, yAxis.convertToPixel(a.high!))
      ctx.lineTo(x2, yAxis.convertToPixel(b.high!))
      ctx.lineTo(x2, yAxis.convertToPixel(b.low))
      ctx.lineTo(x1, yAxis.convertToPixel(a.low))
      ctx.fill()
    }
    return false
  },
})
