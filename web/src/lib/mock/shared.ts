// Phần dùng chung của các mô-đun trong nguồn giả lập.
import type { SymbolMeta } from '../feed'
import type { Alert, Bar, CoinCluster, Horizon } from '../types'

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

export { distribution } from '../distribution'

/** Biến động giá (%) sau 5, 15, 60 phút kể từ nến `index`. `bars` là các phút liền nhau. */
export function forwardReturns(bars: Bar[], index: number): Record<Horizon, number | null> {
  const after = (minutes: number) => {
    const next = bars[index + minutes]
    return next ? (next.close / bars[index].close - 1) * 100 : null
  }
  return { 5: after(5), 15: after(15), 60: after(60) }
}
