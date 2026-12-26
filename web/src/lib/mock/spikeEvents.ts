// Bản giả lập của phần Batch: sự kiện đột biến 30 ngày và hồ sơ khối lượng theo giờ.
import { MINUTE_MS, type Alert, type Bar, type SpikeEvent, type VolumeBaselineHour } from '../types'
import { evaluate } from './rule'
import { forwardReturns, type MockContext } from './shared'

/** `alert` là VOLUME_SPIKE phát tại nến `bars[index]`. */
function toEvent(alert: Alert, bars: Bar[], index: number): SpikeEvent {
  const after = forwardReturns(bars, index)
  return {
    symbol: alert.symbol,
    window_start_ms: alert.event_time_ms,
    severity: alert.severity,
    direction: alert.direction,
    kind: alert.kind!,
    volume_z: alert.metrics.volume_z,
    quote_volume: alert.metrics.quote_volume,
    fwd_return_5m: after[5],
    fwd_return_15m: after[15],
    fwd_return_60m: after[60],
  }
}

export function createSpikeStore(ctx: MockContext) {
  let pass: Promise<SpikeEvent[]> | null = null
  const baselines = new Map<string, VolumeBaselineHour[]>()

  async function scanArchive(): Promise<SpikeEvent[]> {
    const events: SpikeEvent[] = []
    for (const { symbol } of ctx.symbols()) {
      // Nhường vòng lặp sự kiện giữa các cặp: sinh lại kho của một cặp tốn thời gian, màn phải còn phản hồi.
      await new Promise((resolve) => setTimeout(resolve, 0))
      const archive = ctx.archive(symbol)
      // Nối phần trực tiếp để giá sau đó của các sự kiện cuối kho tính được qua ranh giới.
      const bars = archive.concat(ctx.live(symbol))
      const lastAlertMs = new Map<string, number>()
      archive.forEach((bar, index) => {
        for (const alert of evaluate(bar, lastAlertMs))
          if (alert.alert_type === 'VOLUME_SPIKE') events.push(toEvent(alert, bars, index))
      })
    }
    return events
  }

  return {
    /** Mọi sự kiện, mới nhất đứng đầu. */
    async events(): Promise<SpikeEvent[]> {
      pass ??= scanArchive().catch((error: unknown) => {
        pass = null
        throw error
      })
      const archived = await pass
      // Phần trực tiếp đọc đúng cảnh báo mà màn trực tiếp đang hiện, để hai nơi ra cùng một con số (AT-04).
      const live = ctx
        .alerts()
        .filter((alert) => alert.alert_type === 'VOLUME_SPIKE')
        .map((alert) =>
          toEvent(alert, ctx.live(alert.symbol), (alert.event_time_ms - ctx.liveStartMs) / MINUTE_MS),
        )
      return [...live, ...archived].sort((a, b) => b.window_start_ms - a.window_start_ms)
    },

    /** 24 giờ UTC. Giữ lại sau lần tính đầu vì Batch thật chỉ cập nhật mỗi ngày. */
    baseline(symbol: string): VolumeBaselineHour[] {
      const cached = baselines.get(symbol)
      if (cached) return cached
      const hours = Array.from({ length: 24 }, (): number[] => [])
      for (const bar of ctx.archive(symbol).concat(ctx.live(symbol)))
        hours[new Date(bar.window_start_ms).getUTCHours()].push(bar.quote_volume)
      const rows = hours.map((volumes, hour_utc) => {
        const sorted = volumes.sort((a, b) => a - b)
        const n = sorted.length
        return {
          hour_utc,
          median: n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : 0,
          p95: n ? sorted[Math.ceil(n * 0.95) - 1] : 0,
        }
      })
      baselines.set(symbol, rows)
      return rows
    },
  }
}
