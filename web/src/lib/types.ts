// Tên trường giữ đúng bản ghi Speed phát ra (speed_layer/README.md, mục "Đầu ra"),
// để khi có Backend web chỉ phải thay nguồn dữ liệu, không phải đổi màn.

export type Period = '1m' | '5m' | '15m' | '1h'

export const PERIOD_MINUTES: Record<Period, number> = { '1m': 1, '5m': 5, '15m': 15, '1h': 60 }

export const MINUTE_MS = 60_000

/** Một nến kèm bảng chỉ số (đặc tả chương 8). */
export interface Bar {
  symbol: string
  window_start_ms: number
  open: number
  high: number
  low: number
  close: number
  /** Giá trị khớp lệnh, USDT. */
  quote_volume: number
  trade_count: number
  taker_buy_quote_volume: number
  taker_buy_ratio: number
  /** Số nến lịch sử đã dùng để so sánh. Dưới 20 thì các chỉ số so sánh là null. */
  history_bars: number
  volume_z: number | null
  volume_ratio: number | null
  trade_count_ratio: number | null
  avg_trade_size_ratio: number | null
  return_pct: number | null
  return_z: number | null
  /** Các trường mô hình là null cho tới khi Batch có mô hình đang dùng. */
  anomaly_score: number | null
  up_prob_15m: number | null
  /** false là nến đang chạy: chỉ để hiển thị, không sinh cảnh báo. */
  closed: boolean
}

export type AlertType = 'VOLUME_SPIKE' | 'WHALE' | 'PRICE_SPIKE' | 'ML_PUMP_DUMP'
export type Severity = 'medium' | 'high'
export type Direction = 'buy' | 'sell' | 'mixed'
export type SpikeKind = 'large_orders' | 'crowd'

export interface Alert {
  alert_id: string
  alert_type: AlertType
  symbol: string
  event_time_ms: number
  severity: Severity
  direction: Direction
  /** Chỉ có ở VOLUME_SPIKE. */
  kind?: SpikeKind
  /** VOLUME_SPIKE và PRICE_SPIKE: bảng chỉ số của nến. WHALE: quote_quantity, vwap, threshold. */
  metrics: Record<string, number>
}

/** Bốn số tổng quan của W-MON-01. Phần so sánh là null khi chưa đủ dữ liệu kỳ trước. */
export interface Overview {
  alerts_today: number
  alerts_yesterday: number | null
  hottest: { symbol: string; volume_z: number; window_start_ms: number } | null
  quote_volume_24h: number
  quote_volume_prev_24h: number | null
  whales_1h: number
  whales_prev_1h: number
}

export interface Ticker {
  symbol: string
  last: number
  change_pct_24h: number
  high_24h: number
  low_24h: number
  quote_volume_24h: number
}

export interface FeedStatus {
  state: 'connecting' | 'live' | 'offline' | 'error'
  /** Thời điểm nhận dữ liệu gần nhất; màn dùng để ghi "dữ liệu dừng lúc nào" khi mất kết nối. */
  last_event_ms: number | null
}
