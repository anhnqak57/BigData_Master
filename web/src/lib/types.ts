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
  /** M4a: khối lượng dự kiến của nến, USDT. */
  volume_forecast: number | null
  /** Dải khối lượng dự kiến, do nguồn dữ liệu tính từ sai số của M4a. */
  volume_forecast_low: number | null
  volume_forecast_high: number | null
  volume_vs_forecast: number | null
  /** M4b: giá đóng cửa dự báo sau 15 phút và sai số (cùng đơn vị giá). */
  price_forecast_15m: number | null
  price_forecast_15m_rmse: number | null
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
  /** Chỉ đếm VOLUME_SPIKE, cùng ngày với alerts_today. */
  spikes_today: number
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

export type ClusterId = 'stable' | 'medium' | 'volatile'
export interface CoinCluster { symbol: string; cluster: ClusterId; return_std_pct: number; avg_quote_volume: number; spikes_per_day: number }

export type ModelId = 'm1_anomaly' | 'm2_up_15m' | 'm3_clusters' | 'm4a_volume' | 'm4b_price'
/** Phiên bản đang dùng của một mô hình. */
export interface ModelInfo {
  id: ModelId
  version: string
  trained_at_ms: number
  /** Đo trên tập kiểm tra. M1: auc. M2: auc, accuracy. M3: silhouette. M4a, M4b: rmse. */
  metrics: Partial<Record<'auc' | 'accuracy' | 'silhouette' | 'rmse', number>>
  /** RMSE của cách đoán đơn giản, cùng đơn vị với metrics.rmse. Chỉ M4a và M4b có. */
  baseline_rmse: number | null
}

export type Horizon = 5 | 15 | 60
export interface ReturnBin { from_pct: number; to_pct: number; count: number }
/** Phân phối biến động giá sau `horizon` phút. */
export interface ReturnDistribution {
  horizon: Horizon
  /** Số lần đã đủ thời gian để biết giá sau đó. */
  count: number
  mean_pct: number | null
  /** Tỷ lệ số lần giá tăng, 0 đến 1. */
  up_ratio: number | null
  bins: ReturnBin[]
}
export interface SpikeEvent {
  symbol: string; window_start_ms: number; severity: Severity; direction: Direction; kind: SpikeKind; volume_z: number; quote_volume: number
  /** null khi chưa đủ thời gian sau sự kiện. */
  fwd_return_5m: number | null; fwd_return_15m: number | null; fwd_return_60m: number | null
}
/** Khoảng nửa mở: from_ms <= t < to_ms. */
export interface SpikeQuery { from_ms: number; to_ms: number; symbol?: string; direction?: Direction }
export type ReturnGroup =
  | { by: 'direction'; value: Direction; horizons: ReturnDistribution[] }
  | { by: 'kind'; value: SpikeKind; horizons: ReturnDistribution[] }
export interface SpikeStats {
  total: number
  /** [thứ][giờ]: thứ 0 là thứ Hai, theo múi giờ đã yêu cầu. */
  by_weekday_hour: number[][]
  /** Giảm dần theo count; có cả cặp không có đột biến. */
  by_symbol: { symbol: string; count: number }[]
  /** Năm nhóm: ba hướng rồi hai kiểu; mỗi nhóm đủ 5, 15, 60 phút. */
  returns: ReturnGroup[]
  /** Khoảng dữ liệu thật sự có. */
  data_from_ms: number; data_to_ms: number
}
/** Mới nhất đứng đầu. */
export interface SpikePage { total: number; events: SpikeEvent[] }
export interface VolumeBaselineHour { hour_utc: number; median: number; p95: number }

export type RuleMetric =
  | 'quote_volume' | 'volume_z' | 'volume_ratio' | 'taker_buy_ratio' | 'trade_count_ratio' | 'avg_trade_size_ratio'
  | 'return_pct' | 'return_z' | 'anomaly_score' | 'up_prob_15m' | 'volume_forecast' | 'volume_vs_forecast' | 'price_forecast_15m'
export interface RuleCondition { metric: RuleMetric; op: '>=' | '<='; value: number }
export type RuleScope = { type: 'symbols'; symbols: string[] } | { type: 'cluster'; cluster: ClusterId }
export interface RuleDraft { name: string; join: 'and' | 'or'; conditions: RuleCondition[]; scope: RuleScope; cooldown_minutes: number }
export interface UserRule extends RuleDraft { rule_id: string; enabled: boolean; created_ms: number }
/** Bản ghi lịch sử: giữ nguyên khi quy tắc bị sửa hoặc xóa (đặc tả 5.3). */
export interface RuleAlert {
  /** `RULE|{rule_id}|{symbol}|{event_time_ms}` */
  alert_id: string
  rule_id: string
  /** Tên quy tắc tại lúc phát. */
  rule_name: string
  symbol: string
  event_time_ms: number
  metrics: Partial<Record<RuleMetric, number>>
}
/** `returns` đủ 5, 15, 60 phút. */
export interface BacktestResult { from_ms: number; to_ms: number; alerts: number; returns: ReturnDistribution[] }

export interface Session { username: string }
export interface AccountInfo { username: string; created_ms: number; rules_total: number; rules_enabled: number; drawings_total: number }
/** Tên hình trùng tên overlay của KLineCharts; `zone` do ứng dụng đăng ký. */
export type DrawingTool = 'segment' | 'horizontalStraightLine' | 'zone' | 'fibonacciLine'
export interface Drawing { id: string; tool: DrawingTool; points: { timestamp: number; value: number }[] }
/** Lưu theo tài khoản và cặp (đặc tả 4.2). indicators null: chưa từng lưu. */
export interface ChartSettings { drawings: Drawing[]; indicators: Record<string, { on: boolean; params: number[] }> | null }

export type FeedErrorCode = 'unauthenticated' | 'invalid_credentials' | 'username_taken' | 'invalid_input' | 'rule_limit' | 'not_found'
/** Lỗi nghiệp vụ; `message` là câu tiếng Việt hiện thẳng cho người dùng. */
export class FeedError extends Error {
  readonly code: FeedErrorCode
  constructor(code: FeedErrorCode, message: string) {
    super(message)
    this.code = code
  }
}
