import './style.css'
import {
  createIcons,
  ChartCandlestick,
  ChartLine,
  ChartNoAxesCombined,
  Layers,
  RefreshCw,
  Clock3,
  ArrowDownUp,
  ArrowLeftRight,
  Maximize,
  ChevronLeft,
  ChevronRight,
  Zap,
} from 'lucide'
import { draw, fit } from './chart'

createIcons({
  icons: {
    ChartCandlestick,
    ChartLine,
    ChartNoAxesCombined,
    Layers,
    RefreshCw,
    Clock3,
    ArrowDownUp,
    ArrowLeftRight,
    Maximize,
    ChevronLeft,
    ChevronRight,
    Zap,
  },
})
const $ = (id) => document.getElementById(id)
const set = (id, value) => ($(id).textContent = value)
const esc = (x) =>
  String(x).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fmt = (x, n = 2) =>
  x == null ? '—' : Number(x).toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n })
const price = (p) => fmt(p, p == null || p >= 100 ? 2 : p >= 1 ? 3 : 5)
const pct = (x) => (x == null ? '—' : (x > 0 ? '+' : '') + fmt(x) + '%')
const sign = (x) => (x < 0 ? 'down' : 'up')
const short = (x) =>
  x == null
    ? '—'
    : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(x)
const stamp = (t) => new Date(t).toISOString().slice(5, 16).replace('T', ' ')
const clock = (t) => new Date(t).toISOString().slice(11, 19)
const code = (s) => s.replace(/USDT$/, '')
const icons = (s) => '<img alt="" src="/coins/' + encodeURIComponent(code(s).toLowerCase()) + '.svg">'
const names = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  XRP: 'XRP',
  BNB: 'BNB',
  ADA: 'Cardano',
  LTC: 'Litecoin',
  AVAX: 'Avalanche',
  DOGE: 'Dogecoin',
  LINK: 'Chainlink',
}
let symbol = 'BTCUSDT',
  mode = 'live',
  kind = 'line',
  range = 60,
  interval = '1m',
  historyStack = [null],
  historical = null
let page,
  latest,
  markets = [],
  sort = 0,
  runList = [],
  request = 0,
  insightRequest = 0,
  liveBusy = false
const row = (values) => '<tr>' + values.map((v) => '<td>' + v + '</td>').join('') + '</tr>'
const table = (head, rows) =>
  '<table><thead><tr>' +
  head.map((x) => '<th>' + x + '</th>').join('') +
  '</tr></thead><tbody>' +
  rows.join('') +
  '</tbody></table>'
const empty = '<div class="empty">Chưa có dữ liệu cho lựa chọn này</div>'
const error = (e) => {
  set('error', e.message)
  $('error').hidden = false
}
async function get(path, params = {}) {
  const r = await fetch('/api/v1/' + path + '?' + new URLSearchParams(params), {
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  })
  if (!r.ok) throw Error('Không tải được ' + path + ' (' + r.status + '). Hãy kiểm tra dịch vụ và làm mới.')
  return r.json()
}
function spark(points, color) {
  if (points.length < 2) return '—'
  const lo = Math.min(...points),
    span = Math.max(...points) - lo
  const path = points.map(
    (p, i) =>
      ((i * 80) / (points.length - 1)).toFixed(1) +
      ',' +
      (span ? 22 - ((p - lo) * 20) / span : 12).toFixed(1),
  )
  return (
    '<svg class="spark" viewBox="0 0 80 24" preserveAspectRatio="none"><polyline stroke="' +
    color +
    '" stroke-linejoin="round" stroke-width="1.5" fill="none" points="' +
    path.join(' ') +
    '"/></svg>'
  )
}
function watch() {
  const all = markets.map((m) => ({
    ...m,
    last: m.prices.at(-1),
    change: m.first ? (m.prices.at(-1) / m.first - 1) * 100 : null,
  }))
  if (sort) all.sort((a, b) => sort * (b.change - a.change))
  set('total', all.length)
  $('coins').innerHTML = all
    .map(
      (
        m,
      ) => `<button class="coin ${symbol === m.symbol ? 'selected' : ''}" data-symbol="${esc(m.symbol)}" title="${esc(m.symbol)} · ${m.last_ms ? clock(m.last_ms) + ' UTC' : 'Đang chờ'}">
    <span class="marketname">${icons(m.symbol)}${esc(code(m.symbol))}</span><span>${price(m.last)}</span>
    ${spark(m.prices, m.change < 0 ? '#ff7588' : '#51e3b2')}<span class="${sign(m.change)}">${pct(m.change)}</span></button>`,
    )
    .join('')
}
function labelSymbol(s) {
  $('chosen').innerHTML =
    `<div class="asset">${icons(s)}${esc(names[code(s)] || code(s))}<span>${esc(code(s))}/USDT</span></div>`
}
function selectSymbol(s) {
  symbol = s
  labelSymbol(s)
  latest = null
  historyStack = [null]
  watch()
  controls()
  loadMarket()
  poll()
}
function controls() {
  const live = mode === 'live'
  $('pages').hidden = $('indicator').hidden = live
  document.querySelectorAll('#mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode))
  document.querySelectorAll('#kind button').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind))
  $('ranges').innerHTML = (live ? ['15m', '30m', '60m'] : ['1m', '5m', '15m', '1h'])
    .map(
      (r) =>
        '<button class="' +
        (r === (live ? range + 'm' : interval) ? 'on' : '') +
        '" data-range="' +
        r +
        '">' +
        r +
        '</button>',
    )
    .join('')
}
function showChart() {
  if (page !== 'market') return
  const live = mode === 'live',
    data = live ? latest : historical
  const bars = live
    ? (data?.bars || []).filter(
        (b) => b.open_time_ms >= Math.floor(data.now / 60000) * 60000 - (range - 1) * 60000,
      )
    : data?.data || []
  const start = bars[0],
    end = bars.at(-1)
  set('priceLabel', live ? 'Giá gần nhất · USDT' : 'Giá đóng · USDT')
  set('price', price(end?.close))
  const change = end ? (end.close / start.open - 1) * 100 : null
  set('delta', pct(change))
  $('delta').className = sign(change)
  set('high', end ? price(Math.max(...bars.map((b) => b.high))) : '—')
  set('low', end ? price(Math.min(...bars.map((b) => b.low))) : '—')
  set('volume', end ? short(bars.reduce((t, b) => t + b.quote_volume, 0)) : '—')
  set(
    'source',
    live
      ? latest?.trades.length
        ? 'Khớp lúc ' + clock(latest.trades[0].ts) + ' UTC'
        : 'Đang chờ giao dịch'
      : 'MongoDB · Batch',
  )
  set(
    'window',
    end
      ? (live ? 'Nến 1 phút · ' : 'Nến ' + interval + ' · ') +
          stamp(start.open_time_ms) +
          ' – ' +
          stamp(end.open_time_ms) +
          ' UTC · ' +
          bars.length +
          ' nến'
      : '',
  )
  const indicator = live ? '' : $('indicator').value
  draw(
    [mode, symbol, live ? range : interval, kind, indicator, historyStack.at(-1)].join('/'),
    bars,
    kind,
    indicator,
    !live && interval === '1m' ? data?.events || [] : [],
    price,
  )
  set('empty', data ? 'Chưa có dữ liệu trong khoảng này' : 'Đang tải…')
  $('older').disabled = !historical?.more
  $('newer').disabled = historyStack.length <= 1
}
function showEvents(events) {
  const dirs = { buy: 'Mua', sell: 'Bán', mixed: 'Hai chiều' }
  $('events').innerHTML =
    events
      .slice(0, 8)
      .map((e) =>
        row([
          stamp(e.open_time_ms),
          `<span class="${e.direction === 'buy' ? 'up' : e.direction === 'sell' ? 'down' : ''}">${dirs[e.direction]}</span>`,
          fmt(e.volume_z),
          `<span class="${sign(e.fwd_return_15m)}">${pct(e.fwd_return_15m)}</span>`,
        ]),
      )
      .join('') || '<tr><td colspan="4">Không có đột biến trong kỳ</td></tr>'
  set(
    'eventNote',
    symbol + ' · ' + (mode === 'live' ? 'Các sự kiện lịch sử gần nhất' : 'Trong khoảng nến đang xem'),
  )
}
async function loadMarket(quiet = false) {
  const id = ++request
  const before = historyStack.at(-1)
  if (!quiet) {
    historical = null
    showChart()
    showEvents([])
  }
  try {
    if (mode === 'history') {
      const result = await get('history', { symbol, interval, ...(before ? { before } : {}) })
      if (id !== request) return
      historical = result
      showChart()
      showEvents(result.events)
    } else {
      const result = await get('latest-spikes', { symbol })
      if (id === request) showEvents(result.data)
    }
  } catch (e) {
    if (id === request) error(e)
  }
}
function renderTrades() {
  const trades = latest?.trades || []
  set('tapeLabel', symbol + ' · Kafka')
  $('tape').innerHTML =
    trades
      .slice(0, 8)
      .map((t) =>
        row([
          clock(t.ts),
          t.side === 'buy' ? '<span class="up">Mua</span>' : '<span class="down">Bán</span>',
          price(t.price),
          fmt(t.qty, 6),
          fmt(t.qty * t.price),
        ]),
      )
      .join('') || '<tr><td colspan="5">Đang chờ giao dịch…</td></tr>'
}
async function poll() {
  if (liveBusy) return
  liveBusy = true
  const selected = symbol
  try {
    const r = await get('live', { symbol: selected })
    if (selected !== symbol) return
    latest = r
    markets = r.markets
    const peak = Math.max(1, ...r.activity)
    $('rate').innerHTML = r.activity
      .map((n, i) => {
        const t = clock(r.now - (29 - i) * 60000).slice(0, 5)
        return `<div title="${t} UTC · ${fmt(n, 0)} giao dịch" style="height:${Math.max(1, (n / peak) * 100)}%"><span>${i % 6 === 0 ? t : ''}</span></div>`
      })
      .join('')
    set(
      'rateNote',
      fmt(
        r.activity.reduce((a, b) => a + b, 0),
        0,
      ) + ' giao dịch đã nhận · 30 phút gần nhất · UTC',
    )
    const delay = r.now - Math.max(0, ...markets.map((m) => m.last_ms || 0))
    const ok = r.connected && delay < 30000
    set('status', ok ? 'Đang nhận dữ liệu' : r.connected ? 'Chờ giao dịch' : 'Mất kết nối Kafka')
    $('status').classList.toggle('warn', !ok)
    if (!$('focus').options.length) {
      $('focus').innerHTML = markets.map((m) => '<option>' + esc(m.symbol) + '</option>').join('')
      $('focus').value = symbol
      if (page === 'insights') insights()
    }
    if (page === 'market') {
      watch()
      renderTrades()
      if (mode === 'live') showChart()
    }
  } catch (e) {
    set('status', 'Mất kết nối')
    $('status').className = 'warn'
  } finally {
    liveBusy = false
    if (selected !== symbol) poll()
  }
}

$('coins').onclick = (e) => {
  const b = e.target.closest('button')
  if (b) {
    selectSymbol(b.dataset.symbol)
    renderTrades()
  }
}
$('sort').onclick = () => {
  sort = sort === 1 ? -1 : 1
  watch()
}
$('mode').onclick = (e) => {
  const b = e.target.closest('button')
  if (!b || mode === b.dataset.mode) return
  mode = b.dataset.mode
  kind = mode === 'live' ? 'line' : 'candles'
  historyStack = [null]
  controls()
  loadMarket()
}
$('kind').onclick = (e) => {
  const b = e.target.closest('button')
  if (b) {
    kind = b.dataset.kind
    controls()
    showChart()
  }
}
$('ranges').onclick = (e) => {
  const r = e.target.dataset.range
  if (!r) return
  if (mode === 'live') {
    range = parseInt(r)
    showChart()
  } else {
    interval = r
    historyStack = [null]
    loadMarket()
  }
  controls()
}
$('indicator').onchange = showChart
$('older').onclick = () => {
  historyStack.push(historical.data[0].open_time_ms)
  loadMarket()
}
$('newer').onclick = () => {
  historyStack.pop()
  loadMarket()
}
$('fit').onclick = fit

async function insights() {
  const id = ++insightRequest,
    s = $('focus').value
  set('pairInfo', '')
  if (!s) return
  const sets = $('pattern').value === 'sets'
  try {
    const [corr, clusters, patterns, baseline] = await Promise.all([
      get('correlations', { period: $('period').value }),
      get('clusters'),
      sets ? get('itemsets', { symbol: s }) : get('association-rules', { antecedent: s }),
      get('volume-baseline', { symbol: s }),
    ])
    if (id !== insightRequest) return
    const syms = markets.map((m) => m.symbol)
    const matrix = new Map(corr.data.map((c) => [[c.symbol_a, c.symbol_b].join('/'), c]))
    $('heat').innerHTML = corr.data.length
      ? table(
          ['', ...syms.map(code)],
          syms.map((a) =>
            row([
              code(a),
              ...syms.map((b) => {
                const pair = matrix.get([a, b].sort().join('/')),
                  v = a === b ? 1 : pair?.pearson
                const title =
                  code(a) +
                  ' / ' +
                  code(b) +
                  ' · ' +
                  fmt(v, 4) +
                  (pair ? ' · ' + fmt(pair.samples, 0) + ' mẫu' : '')
                return `<button title="${esc(title)}" style="background:rgba(${v < 0 ? '235,82,113' : '49,202,158'},${v == null ? 0 : 0.06 + Math.abs(v) ** 2 * 0.62})">${fmt(v)}</button>`
              }),
            ]),
          ),
        )
      : empty
    const label = { stable: 'Ổn định', medium: 'Trung bình', volatile: 'Biến động mạnh' }
    $('clusters').innerHTML =
      clusters.data
        .map(
          (m) =>
            `<div><div class="marketname">${icons(m.symbol)}${esc(code(m.symbol))}</div><span class="sub">${label[m.cluster] || '—'}</span><span title="Số đột biến mỗi ngày">${fmt(m.spikes_per_day)}/ngày</span></div>`,
        )
        .join('') || empty
    const peak = Math.max(1, ...baseline.data.map((b) => b.p95))
    $('baseline').innerHTML =
      baseline.data
        .map(
          (b) =>
            `<div title="${b.hour_of_day}h UTC · P50 ${fmt(b.median)} · P95 ${fmt(b.p95)}" style="height:${(b.p95 / peak) * 100}%"><b style="height:${b.p95 ? (b.median / b.p95) * 100 : 0}%"></b><span>${b.hour_of_day}</span></div>`,
        )
        .join('') || empty
    const group = (a) => a.map((x) => esc(code(x))).join(' + ')
    $('patterns').innerHTML = !patterns.data.length
      ? empty
      : sets
        ? table(
            ['Tập coin', 'Số lần', 'Support'],
            patterns.data.map((p) => row([group(p.items), p.freq, fmt(100 * p.support) + '%'])),
          )
        : table(
            ['Luật', 'Số lần', 'Confidence', 'Lift'],
            patterns.data.map((p) =>
              row([
                group(p.antecedent) + ' → ' + group(p.consequent),
                p.freq,
                fmt(p.confidence * 100) + '%',
                fmt(p.lift) + '×',
              ]),
            ),
          )
  } catch (e) {
    error(e)
  }
}
$('focus').onchange = $('period').onchange = $('pattern').onchange = insights
$('heat').onclick = (e) => {
  if (e.target.title) set('pairInfo', e.target.title)
}
const outputs = {
  ohlcv_1m: 'Nến 1 phút',
  ohlcv_5m: 'Nến 5 phút',
  ohlcv_15m: 'Nến 15 phút',
  ohlcv_1h: 'Nến 1 giờ',
  bar_features: 'Đặc trưng nến',
  spike_events: 'Đột biến',
  volume_baseline: 'Khối lượng theo giờ',
  coin_clusters: 'Phân cụm',
  association_rules: 'Luật kết hợp',
  frequent_itemsets: 'Tập phổ biến',
  coin_correlations: 'Tương quan',
  technical_indicators: 'Chỉ báo kỹ thuật',
}
const modelNames = {
  m1_anomaly: 'M1 · Bất thường',
  m2_up_15m: 'M2 · Hướng giá',
  m3_clusters: 'M3 · Phân cụm',
  m4a_volume: 'M4a · Khối lượng',
  m4b_price: 'M4b · Giá 15 phút',
}
function output() {
  const selected = runList.find((r) => r.started_at === $('run').value)
  const counts =
    selected?.counts ||
    Object.assign(
      {},
      ...runList
        .slice()
        .reverse()
        .filter((r) => r.status === 'success')
        .map((r) => r.counts),
    )
  const max = Math.max(1, ...Object.values(counts))
  $('output').innerHTML =
    Object.entries(counts)
      .map(
        ([key, value]) =>
          `<div class="data-row" title="${esc(key)}"><span>${outputs[key] || esc(key)}</span><em><span style="width:${value ? Math.max(1, (value / max) * 100) : 0}%"></span></em><b>${fmt(value, 0)}</b></div>`,
      )
      .join('') || empty
}
$('run').onchange = output
async function batch() {
  try {
    const [runs, models] = await Promise.all([get('admin/batch-runs'), get('models')])
    runList = runs.data
    const top = runList[0]
    set('asof', top ? 'Mốc kết thúc (loại trừ) · ' + top.end_exclusive + ' UTC' : 'Chưa có lượt chạy')
    const counts = Object.assign(
      {},
      ...runList
        .slice()
        .reverse()
        .filter((r) => r.status === 'success')
        .map((r) => r.counts),
    )
    $('summary').innerHTML = [
      ['Nến 1 phút', fmt(counts.ohlcv_1m, 0)],
      ['Đột biến', fmt(counts.spike_events, 0)],
      ['Chỉ báo kỹ thuật', fmt(counts.technical_indicators, 0)],
      ['Mô hình', models.data.length],
    ]
      .map(([k, v]) => `<div class="metric">${k}<strong>${v}</strong></div>`)
      .join('')
    const chosen = $('run').value
    const runName = (r) => esc(r.job || 'Batch gốc')
    $('run').innerHTML =
      '<option value="">Mới nhất từng bảng</option>' +
      runList
        .map(
          (r) => `<option value="${esc(r.started_at)}">${runName(r)} · ${stamp(r.started_at + 'Z')}</option>`,
        )
        .join('')
    if (runList.some((r) => r.started_at === chosen)) $('run').value = chosen
    output()
    $('runs').innerHTML = runList.length
      ? table(
          ['Job', 'Bắt đầu UTC', 'Thời lượng', 'Trạng thái'],
          runList.map((r) =>
            row([
              runName(r),
              stamp(r.started_at + 'Z'),
              fmt(r.duration_s, 1) + ' s',
              r.status === 'success'
                ? '<span class="up">Thành công</span>'
                : '<span class="down">Thất bại</span>',
            ]),
          ),
        )
      : empty
    $('models').innerHTML = models.data.length
      ? table(
          ['Mô hình', 'Huấn luyện UTC', 'Chỉ số', 'So sánh cơ sở', 'Trạng thái'],
          models.data.map((m) =>
            row([
              modelNames[m.name] || esc(m.name),
              stamp(m.trained_at),
              ['auc', 'accuracy', 'silhouette', 'rmse']
                .filter((k) => m.metrics[k] != null)
                .map((k) => k.toUpperCase() + ' ' + fmt(m.metrics[k], 4))
                .join(' · '),
              fmt(m.metrics.baseline_rmse, 4),
              m.status === 'trained' ? 'Đã huấn luyện' : esc(m.status),
            ]),
          ),
        )
      : empty
  } catch (e) {
    error(e)
  }
}
function updatePage() {
  $('error').hidden = true
  const views = ['market', 'insights', 'batch']
  const next = location.hash.slice(1)
  page = views.includes(next) ? next : 'market'
  views.forEach((id) => ($(id).hidden = id !== page))
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.hash === '#' + page))
  if (page === 'market') {
    watch()
    renderTrades()
    loadMarket()
    requestAnimationFrame(fit)
  }
  if (page === 'batch') batch()
  if (page === 'insights') {
    if ($('focus').options.length) $('focus').value = symbol
    insights()
  }
  poll()
}
$('refresh').onclick = () => {
  updatePage()
  $('refresh').animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 500 })
}
window.addEventListener('hashchange', updatePage)
setInterval(() => set('clock', clock(Date.now()) + ' UTC'), 1000)
set('clock', clock(Date.now()) + ' UTC')
setInterval(() => {
  if (!document.hidden) poll()
}, 2000)
setInterval(() => {
  if (document.hidden) return
  if (page === 'market') loadMarket(true)
  else if (page === 'batch') batch()
  else insights()
}, 30000)
async function start() {
  try {
    const { data } = await get('symbols')
    symbol = data[0]
    labelSymbol(symbol)
    controls()
    updatePage()
  } catch (e) {
    error(e)
    setTimeout(start, 5000)
  }
}
start()
