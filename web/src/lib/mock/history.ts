// Bản giả lập của phần Batch: truy vấn lịch sử và thống kê đột biến.
import type { Feed } from '../feed'
import { MINUTE_MS, type SpikeEvent, type SpikeQuery } from '../types'
import { statistics, returnsOf, SIMILAR_WINDOW_MS } from '../history'
import { later, type MockContext } from './shared'
import { createSpikeStore } from './spikeEvents'

export type HistoryApi = Pick<Feed, 'getSpikeStats' | 'getSpikeEvents' | 'getSimilarSpikes' | 'getVolumeBaseline'>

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
        return statistics(events, utcOffsetMinutes, ctx.symbols(), ctx.archiveStartMs, ctx.closedMs() + MINUTE_MS)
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
