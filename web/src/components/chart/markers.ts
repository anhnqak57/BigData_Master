// Đổi cảnh báo thành điểm đánh dấu trên biểu đồ nến. Tách khỏi KChart để kiểm thử được mà không cần canvas.
import { num } from '@/lib/format'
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
    if (alert.alert_type !== 'VOLUME_SPIKE') return []
    const timestamp = Math.floor(alert.event_time_ms / span) * span
    const bar = bars.get(timestamp)
    if (!bar) return []
    return {
      alert_type: alert.alert_type,
      timestamp,
      value: bar.high,
      text: `z = ${num(alert.metrics.volume_z, 1)}`,
      // Mức độ có màu riêng, không dùng lại xanh và đỏ của giá (đặc tả 3.1).
      color: alert.severity === 'high' ? '#f87171' : '#fbbf24',
    }
  })
}
