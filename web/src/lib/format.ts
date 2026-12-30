import type { Alert, ClusterId, Direction, Severity, SpikeKind } from './types'

const numberFormats = new Map<number, Intl.NumberFormat>()

/** Số theo kiểu Việt Nam: dấu chấm ngăn nghìn, dấu phẩy thập phân. */
export function num(value: number, digits = 0): string {
  let format = numberFormats.get(digits)
  if (!format) {
    format = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    numberFormats.set(digits, format)
  }
  return format.format(value)
}

export function signedPct(value: number, digits = 2): string {
  return `${value > 0 ? '+' : ''}${num(value, digits)}%`
}

/** Giá trị USDT lớn, rút gọn theo triệu và tỷ. */
export function compactUsdt(value: number): string {
  if (value >= 1e9) return `${num(value / 1e9, 2)} tỷ`
  if (value >= 1e6) return `${num(value / 1e6, 1)} triệu`
  return num(value)
}

// Thời điểm lưu theo UTC, hiển thị theo múi giờ của trình duyệt (đặc tả 3.1).
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false })
const clockSeconds = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

export const time = (ms: number): string => clock.format(ms)

/** Ngày và giờ, cho nơi sự kiện có thể thuộc hôm trước: "25/12 02:16". */
export const dayTime = (ms: number): string => `${day(ms)} ${clock.format(ms)}`
export function day(ms: number): string {
  const date = new Date(ms)
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}`
}
export const timeSeconds = (ms: number): string => clockSeconds.format(ms)

export const DIRECTION_VI: Record<Direction, string> = { buy: 'Mua', sell: 'Bán', mixed: 'Hai chiều' }
/** Lớp màu chữ theo hướng: xanh mua, đỏ bán (D11). */
export const DIRECTION_TEXT: Record<Direction, string> = { buy: 'text-up', sell: 'text-down', mixed: 'text-muted-foreground' }
export const KIND_VI: Record<SpikeKind, string> = { large_orders: 'Lệnh lớn', crowd: 'Đám đông' }
export const CLUSTER_VI: Record<ClusterId, string> = { stable: 'Ổn định', medium: 'Trung bình', volatile: 'Biến động mạnh' }
// Tên mức độ theo đặc tả 5.1.
export const SEVERITY_VI: Record<Severity, string> = { medium: 'Vừa', high: 'Cao' }

/** Dòng mô tả ngắn của một cảnh báo: "Mua · Lệnh lớn", "Cá voi · Bán"... */
export function alertLabel(alert: Alert): string {
  const direction = DIRECTION_VI[alert.direction]
  switch (alert.alert_type) {
    case 'VOLUME_SPIKE':
      return `${direction} · ${alert.kind ? KIND_VI[alert.kind] : 'Đột biến khối lượng'}`
    case 'WHALE':
      return `Cá voi · ${direction}`
    case 'PRICE_SPIKE':
      return alert.direction === 'mixed' && alert.metrics.return_pct !== 0
        ? (alert.metrics.return_pct > 0 ? 'Giá tăng' : 'Giá giảm')
        : `Biến động giá · ${direction}`
    case 'ML_PUMP_DUMP':
      return 'Mô hình: nến bất thường'
  }
}

/** Dòng số liệu của một cảnh báo: thời điểm và chỉ số chính của loại đó. */
export function alertDetail(alert: Alert): string {
  const m = alert.metrics
  const at = time(alert.event_time_ms)
  switch (alert.alert_type) {
    case 'VOLUME_SPIKE':
      return `${at} · z = ${num(m.volume_z, 1)} · ${num(m.quote_volume)} USDT`
    case 'WHALE':
      return `${at} · ${num(m.quote_quantity)} USDT`
    case 'PRICE_SPIKE':
      return `${at} · z = ${num(m.return_z, 1)} · ${signedPct(m.return_pct)}`
    case 'ML_PUMP_DUMP':
      return `${at} · điểm ${num(m.anomaly_score, 2)}`
  }
}
