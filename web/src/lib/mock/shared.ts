// Phần dùng chung của các mô-đun trong nguồn giả lập.
import type { SymbolMeta } from '../feed'
import type { Alert, Bar, CoinCluster, Horizon, ReturnDistribution } from '../types'

export interface MockContext {
  symbols(): SymbolMeta[]
  /** Phút mở của nến đã đóng gần nhất. */
  closedMs(): number
  archiveStartMs: number
  /** Từ mốc này trở đi, nến và cảnh báo nằm sẵn trong bộ nhớ. */
  liveStartMs: number
  /** Nến đã đóng trong [archiveStartMs, liveStartMs), sinh lại khi gọi nên tốn thời gian. */
  archive(symbol: string): Bar[]
  /** Nến đã đóng từ liveStartMs tới nay. */
  live(symbol: string): Bar[]
  /** Cảnh báo mặc định từ liveStartMs tới nay. */
  alerts(): Alert[]
  clusters(): CoinCluster[]
  /** Báo các màn đọc lại snapshot. */
  publish(): void
}

/** Trả lời không đồng bộ như một lời gọi mạng, để màn luôn đi qua trạng thái đang tải. */
export function later<T>(compute: () => T | Promise<T>): Promise<T> {
  return new Promise((resolve, reject) =>
    setTimeout(() => {
      try {
        resolve(compute())
      } catch (error) {
        reject(error)
      }
    }, 150),
  )
}

const BINS = 20
/** Biên trên của dải phân phối (±%) theo số phút. */
const LIMIT_PCT: Record<Horizon, number> = { 5: 1, 15: 2, 60: 4 }

/** 20 khoảng đều nửa mở [from, to); giá trị ngoài dải dồn vào khoảng đầu hoặc cuối, null bị bỏ qua. */
export function distribution(horizon: Horizon, returns: (number | null)[]): ReturnDistribution {
  const limit = LIMIT_PCT[horizon]
  const half = BINS / 2
  const bins = Array.from({ length: BINS }, (_, i) => ({
    from_pct: ((i - half) * limit) / half,
    to_pct: ((i - half + 1) * limit) / half,
    count: 0,
  }))
  const values = returns.filter((value): value is number => value !== null)
  for (const value of values) {
    const index = Math.floor((value * half) / limit) + half
    bins[Math.min(BINS - 1, Math.max(0, index))].count++
  }
  const count = values.length
  return {
    horizon,
    count,
    mean_pct: count ? values.reduce((sum, value) => sum + value, 0) / count : null,
    up_ratio: count ? values.filter((value) => value > 0).length / count : null,
    bins,
  }
}

/** Biến động giá (%) sau 5, 15, 60 phút kể từ nến `index`. `bars` là các phút liền nhau. */
export function forwardReturns(bars: Bar[], index: number): Record<Horizon, number | null> {
  const after = (minutes: number) => {
    const next = bars[index + minutes]
    return next ? (next.close / bars[index].close - 1) * 100 : null
  }
  return { 5: after(5), 15: after(15), 60: after(60) }
}
