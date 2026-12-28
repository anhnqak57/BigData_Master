// Bản giả lập của phần Batch: truy vấn lịch sử và thống kê đột biến.
import type { Feed } from '../feed'
import { MINUTE_MS, type Horizon, type ReturnDistribution, type ReturnGroup, type SpikeEvent, type SpikeQuery } from '../types'
import { distribution, later, type MockContext } from './shared'
import { createSpikeStore } from './spikeEvents'

export type HistoryApi = Pick<Feed, 'getSpikeStats' | 'getSpikeEvents' | 'getSimilarSpikes' | 'getVolumeBaseline'>

const HORIZONS: Horizon[] = [5, 15, 60]
const SIMILAR_WINDOW_MS = 30 * 1440 * MINUTE_MS

function returnsOf(events: SpikeEvent[]): ReturnDistribution[] {
  return HORIZONS.map((horizon) => distribution(horizon, events.map((event) => event[`fwd_return_${horizon}m`])))
}

export function createHistoryApi(ctx: MockContext): HistoryApi {
  const store = createSpikeStore(ctx)

  async function query({ from_ms, to_ms, symbol, direction }: SpikeQuery): Promise<SpikeEvent[]> {
    const events = await store.events()
    return events.filter(
      (e) =>
        e.window_start_ms >= from_ms &&
        e.window_start_ms < to_ms &&
        (!symbol || e.symbol === symbol) &&
        (!direction || e.direction === direction),
    )
  }

  return {
    getSpikeStats: (spikeQuery, utcOffsetMinutes) =>
      later(async () => {
        const events = await query(spikeQuery)
        const by_weekday_hour = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
        const counts = new Map(ctx.symbols().map(({ symbol }) => [symbol, 0]))
        for (const event of events) {
          const local = new Date(event.window_start_ms + utcOffsetMinutes * MINUTE_MS)
          // getUTCDay coi Chủ nhật là 0, hợp đồng coi thứ Hai là 0.
          by_weekday_hour[(local.getUTCDay() + 6) % 7][local.getUTCHours()]++
          counts.set(event.symbol, (counts.get(event.symbol) ?? 0) + 1)
        }
        const returns: ReturnGroup[] = [
          ...(['buy', 'sell', 'mixed'] as const).map((value) => ({
            by: 'direction' as const,
            value,
            horizons: returnsOf(events.filter((e) => e.direction === value)),
          })),
          ...(['large_orders', 'crowd'] as const).map((value) => ({
            by: 'kind' as const,
            value,
            horizons: returnsOf(events.filter((e) => e.kind === value)),
          })),
        ]
        return {
          total: events.length,
          by_weekday_hour,
          by_symbol: [...counts].map(([symbol, count]) => ({ symbol, count })).sort((a, b) => b.count - a.count),
          returns,
          data_from_ms: ctx.archiveStartMs,
          data_to_ms: ctx.closedMs() + MINUTE_MS,
        }
      }),

    getSpikeEvents: (spikeQuery, { offset, limit }) =>
      later(async () => {
        const events = await query(spikeQuery)
        return { total: events.length, events: events.slice(offset, offset + limit) }
      }),

    getSimilarSpikes: ({ symbol, direction, kind, before_ms }) =>
      later(async () => {
        const events = await query({ from_ms: before_ms - SIMILAR_WINDOW_MS, to_ms: before_ms, symbol, direction })
        return returnsOf(events.filter((e) => e.kind === kind))
      }),

    getVolumeBaseline: (symbol) => later(() => store.baseline(symbol)),
  }
}
