// Đổi cảnh báo thành điểm đánh dấu trên biểu đồ nến. Tách khỏi KChart để kiểm thử được mà không cần canvas.
import { compactUsdt, num } from '@/lib/format'
import { MINUTE_MS, PERIOD_MINUTES, type Alert, type AlertType, type Period } from '@/lib/types'

export interface Marker {
  alert_type: AlertType
  timestamp: number
  value: number
  text: string
  color: string
}

export function alertMarkers(
  alerts: Alert[],
  bars: ReadonlyMap<number, { high: number; low: number }>,
  period: Period,
): Marker[] {
  const span = PERIOD_MINUTES[period] * MINUTE_MS
  return alerts.flatMap((alert) => {
    if (alert.alert_type === 'PRICE_SPIKE') return []
    const timestamp = Math.floor(alert.event_time_ms / span) * span
    const bar = bars.get(timestamp)
    if (!bar) return []
    const marker = (value: number, text: string, color: string): Marker => ({
      alert_type: alert.alert_type,
      timestamp,
      value,
      text,
      color,
    })
    switch (alert.alert_type) {
      case 'ML_PUMP_DUMP':
        return marker(bar.low, `Bất thường ${num(alert.metrics.anomaly_score, 2)}`, '#a78bfa')
      case 'WHALE':
        return marker(alert.metrics.vwap, `Cá voi ${compactUsdt(alert.metrics.quote_quantity)}`, alert.direction === 'sell' ? '#ef4444' : '#22c55e')
      case 'VOLUME_SPIKE':
        // Mức độ có màu riêng, không dùng lại xanh và đỏ của giá (đặc tả 3.1).
        return marker(bar.high, `z = ${num(alert.metrics.volume_z, 1)}`, alert.severity === 'high' ? '#f87171' : '#fbbf24')
    }
  })
}
