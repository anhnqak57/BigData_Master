import {
  createChart,
  AreaSeries,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  createSeriesMarkers,
} from 'lightweight-charts'

const mint = '#51e3b2',
  red = '#ff7588'
const elem = (id) => document.getElementById(id)
const date = (ts) => new Date(ts).toISOString().slice(5, 16).replace('T', ' ')
const time = (bar) => bar.open_time_ms / 1000
const overlays = {
  ema: [
    ['ema_12', '#ffc966'],
    ['ema_26', '#b397ff'],
  ],
  sma: [['sma_20', '#ffc966']],
  boll: [
    ['boll_lower', '#8f9fef'],
    ['sma_20', '#ffc966'],
    ['boll_upper', '#8f9fef'],
  ],
  rsi: [['rsi_14', '#bb98ff']],
  macd: [
    ['macd', '#6eacff'],
    ['macd_signal', '#ffc966'],
    ['macd_histogram', '#ae99eb'],
  ],
}
let chart,
  price,
  vol,
  legend = [],
  savedKey,
  markers,
  current,
  byTime

export function draw(key, bars, kind, indicator, events, format) {
  if (!chart) {
    chart = createChart(elem('graph'), {
      autoSize: true,
      layout: {
        background: { color: '#11151b' },
        textColor: '#8c98aa',
        fontFamily: 'JetBrains Mono Variable, monospace',
        fontSize: 10,
      },
      rightPriceScale: { borderVisible: false, minimumWidth: 70 },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        borderColor: '#272d35',
        rightOffset: 1,
        fixLeftEdge: true,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: '#232932', style: 2 } },
      crosshair: { vertLine: { color: '#596574' }, horzLine: { color: '#596574' } },
      localization: { locale: 'vi-VN', timeFormatter: (t) => date(t * 1000) },
    })
    chart.subscribeCrosshairMove(({ time: t }) => {
      const b = byTime?.get(t),
        tip = elem('tip')
      tip.hidden = !b
      if (!b) return
      const extra = legend.map(([k]) => k + ' ' + current(b.indicators?.[k])).join(' · ')
      tip.innerText =
        date(b.open_time_ms) +
        ' UTC\nO ' +
        current(b.open) +
        '  H ' +
        current(b.high) +
        '  L ' +
        current(b.low) +
        '  C ' +
        current(b.close) +
        '\nVOL ' +
        Math.round(b.quote_volume).toLocaleString('en-US') +
        ' USDT' +
        (extra ? '\n' + extra : '')
    })
  }
  const wasEmpty = !byTime?.size
  current = format
  byTime = new Map(bars.map((b) => [time(b), b]))
  elem('empty').hidden = !!bars.length
  const reset = key !== savedKey
  if (reset) {
    markers?.detach()
    for (const s of [price, vol, ...legend.map((x) => x[1])]) if (s) chart.removeSeries(s)
    elem('tip').hidden = true
    const opts = {
      lastValueVisible: true,
      priceLineStyle: 2,
      priceLineColor: '#4bb996a0',
      priceFormat: { type: 'custom', formatter: format, minMove: 0.000001 },
    }
    price =
      kind === 'line'
        ? chart.addSeries(AreaSeries, {
            ...opts,
            lineWidth: 2,
            lineColor: mint,
            topColor: '#42daa938',
            bottomColor: '#42daa902',
            crosshairMarkerRadius: 4,
            lastPriceAnimation: key.startsWith('live') ? 1 : 0,
          })
        : chart.addSeries(CandlestickSeries, {
            ...opts,
            upColor: mint,
            downColor: red,
            wickUpColor: mint,
            wickDownColor: red,
            borderVisible: false,
          })
    price.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.27 } })
    const separate = ['rsi', 'macd'].includes(indicator)
    vol = chart.addSeries(HistogramSeries, {
      priceScaleId: 'volume',
      priceFormat: { type: 'volume' },
      priceLineVisible: false,
      lastValueVisible: false,
      visible: !separate,
    })
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.81, bottom: 0 } })
    legend = (overlays[indicator] || []).map(([field, color]) => {
      const series = chart.addSeries(field === 'macd_histogram' ? HistogramSeries : LineSeries, {
        priceScaleId: separate ? 'secondary' : 'right',
        color,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      })
      if (separate) series.priceScale().applyOptions({ scaleMargins: { top: 0.79, bottom: 0.01 } })
      return [field, series]
    })
    markers = createSeriesMarkers(price, [])
    savedKey = key
  }
  price.setData(
    bars.map((b) =>
      kind === 'line'
        ? { time: time(b), value: b.close }
        : { time: time(b), open: b.open, high: b.high, low: b.low, close: b.close },
    ),
  )
  vol.setData(
    bars.map((b) => ({
      time: time(b),
      value: b.quote_volume,
      color: b.close >= b.open ? '#43c79a75' : '#ef718575',
    })),
  )
  for (const [k, s] of legend)
    s.setData(
      bars.filter((b) => b.indicators?.[k] != null).map((b) => ({ time: time(b), value: b.indicators[k] })),
    )
  const marked = new Set(events.map(time))
  markers.setMarkers(
    bars
      .filter((b) => marked.has(time(b)))
      .map((b) => ({ time: time(b), shape: 'circle', position: 'aboveBar', color: '#ffc966', size: 0.5 })),
  )
  if ((reset || wasEmpty) && bars.length) chart.timeScale().fitContent()
}
export function fit() {
  chart?.timeScale().fitContent()
}
