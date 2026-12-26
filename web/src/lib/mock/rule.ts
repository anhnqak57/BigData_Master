// Bản giả lập của phần Speed làm: tính bảng chỉ số (đặc tả chương 8) và áp quy tắc mặc định (mục 5.1).
// Chỉ nguồn dữ liệu giả lập dùng file này. Trình duyệt không tự tính chỉ số nghiệp vụ khi có Backend web.
import { MINUTE_MS, type Alert, type Bar, type Direction, type Severity, type SpikeKind } from '../types'

export const Z_THRESHOLD = 3
export const MIN_HISTORY = 20
export const BASELINE_BARS = 60
export const COOLDOWN_MS = 5 * MINUTE_MS
export const BUY_RATIO = 0.6
export const SELL_RATIO = 0.4

export type RawBar = Pick<
  Bar,
  'symbol' | 'window_start_ms' | 'open' | 'high' | 'low' | 'close' | 'quote_volume' | 'trade_count' | 'taker_buy_quote_volume'
>

// Chỉ mô hình M4 mới điền được; nến chưa chấm và nến gộp để null.
const NO_FORECAST = {
  volume_forecast: null,
  volume_forecast_low: null,
  volume_forecast_high: null,
  volume_vs_forecast: null,
  price_forecast_15m: null,
  price_forecast_15m_rmse: null,
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function zScore(value: number, sample: number[]): number {
  const avg = mean(sample)
  const std = Math.sqrt(mean(sample.map((x) => (x - avg) ** 2)))
  // Lịch sử phẳng tuyệt đối thì không có thước đo độ lệch; coi như không lệch thay vì chia cho 0.
  return std > 0 ? (value - avg) / std : 0
}

/**
 * Tính bảng chỉ số cho một nến 1 phút đã đóng.
 *
 * `history` là các nến đã đóng liền trước của cùng cặp, cũ trước mới sau; chỉ 60 nến cuối được dùng.
 * Dưới 20 nến lịch sử thì các chỉ số so sánh là null (màn ghi "đang tích lũy dữ liệu").
 */
export function withMetrics(raw: RawBar, history: Bar[]): Bar {
  const prev = history.slice(-BASELINE_BARS)
  const last = prev.at(-1)
  const return_pct = last ? (raw.close / last.close - 1) * 100 : null
  const bar: Bar = {
    ...raw,
    taker_buy_ratio: raw.quote_volume > 0 ? raw.taker_buy_quote_volume / raw.quote_volume : 0.5,
    history_bars: prev.length,
    return_pct,
    volume_z: null,
    volume_ratio: null,
    trade_count_ratio: null,
    avg_trade_size_ratio: null,
    return_z: null,
    anomaly_score: null,
    up_prob_15m: null,
    ...NO_FORECAST,
    closed: true,
  }
  if (prev.length < MIN_HISTORY || return_pct === null) return bar

  const returns = prev.flatMap((b) => (b.return_pct === null ? [] : [b.return_pct]))
  return {
    ...bar,
    volume_z: zScore(Math.log(raw.quote_volume), prev.map((b) => Math.log(b.quote_volume))),
    volume_ratio: raw.quote_volume / mean(prev.map((b) => b.quote_volume)),
    trade_count_ratio: raw.trade_count / mean(prev.map((b) => b.trade_count)),
    avg_trade_size_ratio: raw.quote_volume / raw.trade_count / mean(prev.map((b) => b.quote_volume / b.trade_count)),
    return_z: returns.length > 1 ? zScore(return_pct, returns) : null,
  }
}

function severity(z: number): Severity {
  return Math.abs(z) >= 2 * Z_THRESHOLD ? 'high' : 'medium'
}

function direction(bar: Bar): Direction {
  const up = (bar.return_pct ?? 0) > 0
  const down = (bar.return_pct ?? 0) < 0
  if (bar.taker_buy_ratio >= BUY_RATIO && up) return 'buy'
  if (bar.taker_buy_ratio <= SELL_RATIO && down) return 'sell'
  return 'mixed'
}

function spikeKind(bar: Bar): SpikeKind {
  return (bar.avg_trade_size_ratio ?? 0) >= (bar.trade_count_ratio ?? 0) ? 'large_orders' : 'crowd'
}

/**
 * Áp quy tắc mặc định lên một nến đã đóng và trả về các cảnh báo được phát.
 *
 * `lastAlertMs` giữ thời điểm sự kiện của cảnh báo gần nhất theo khóa "loại|cặp" và được cập nhật tại chỗ.
 * Mã cảnh báo cố định theo sự kiện, nên đánh giá lại cùng một nến không tạo cảnh báo mới.
 */
export function evaluate(bar: Bar, lastAlertMs: Map<string, number>): Alert[] {
  if (!bar.closed) return []
  const alerts: Alert[] = []
  const emit = (alert_type: Alert['alert_type'], z: number, kind?: SpikeKind) => {
    const key = `${alert_type}|${bar.symbol}`
    const last = lastAlertMs.get(key)
    // Cooldown tính theo thời điểm sự kiện trên sàn, không theo lúc xử lý (luật bất biến 6).
    if (last !== undefined && last !== bar.window_start_ms && bar.window_start_ms - last < COOLDOWN_MS) return
    lastAlertMs.set(key, bar.window_start_ms)
    alerts.push({
      alert_id: `${key}|${bar.window_start_ms}`,
      alert_type,
      symbol: bar.symbol,
      event_time_ms: bar.window_start_ms,
      severity: severity(z),
      direction: direction(bar),
      kind,
      metrics: {
        volume_z: bar.volume_z ?? 0,
        return_z: bar.return_z ?? 0,
        volume_ratio: bar.volume_ratio ?? 0,
        trade_count_ratio: bar.trade_count_ratio ?? 0,
        avg_trade_size_ratio: bar.avg_trade_size_ratio ?? 0,
        return_pct: bar.return_pct ?? 0,
        open: bar.open,
        close: bar.close,
        quote_volume: bar.quote_volume,
        trade_count: bar.trade_count,
        taker_buy_ratio: bar.taker_buy_ratio,
      },
    })
  }
  if (bar.volume_z !== null && bar.volume_z >= Z_THRESHOLD) emit('VOLUME_SPIKE', bar.volume_z, spikeKind(bar))
  if (bar.return_z !== null && Math.abs(bar.return_z) >= Z_THRESHOLD) emit('PRICE_SPIKE', bar.return_z)
  return alerts
}

/**
 * Gộp nến 1 phút thành nến `minutes` phút. Đầu vào đã sắp theo thời gian.
 *
 * Bảng chỉ số chỉ định nghĩa trên nến 1 phút (đặc tả 8.1) nên nến gộp để null.
 * Nến gộp chỉ `closed` khi phút cuối của khung đã đóng.
 */
export function aggregate(bars: Bar[], minutes: number): Bar[] {
  if (minutes === 1) return bars
  const span = minutes * MINUTE_MS
  const out: Bar[] = []
  for (const bar of bars) {
    const start = Math.floor(bar.window_start_ms / span) * span
    const isLastMinute = bar.window_start_ms === start + span - MINUTE_MS
    const current = out.at(-1)
    if (current?.window_start_ms !== start) {
      out.push({
        ...bar,
        window_start_ms: start,
        closed: bar.closed && isLastMinute,
        volume_z: null,
        volume_ratio: null,
        trade_count_ratio: null,
        avg_trade_size_ratio: null,
        return_pct: null,
        return_z: null,
        anomaly_score: null,
        up_prob_15m: null,
        ...NO_FORECAST,
      })
      continue
    }
    current.high = Math.max(current.high, bar.high)
    current.low = Math.min(current.low, bar.low)
    current.close = bar.close
    current.quote_volume += bar.quote_volume
    current.trade_count += bar.trade_count
    current.taker_buy_quote_volume += bar.taker_buy_quote_volume
    current.taker_buy_ratio = current.quote_volume > 0 ? current.taker_buy_quote_volume / current.quote_volume : 0.5
    current.closed = bar.closed && isLastMinute
  }
  return out
}
