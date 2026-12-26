// Mọi dữ liệu của màn đi qua interface này (đặc tả 7.4: Backend web cấp cho Trình duyệt).
// Hiện chỉ có nguồn giả lập; khi có Backend web thì thay bằng bản gọi API ở dòng cuối file.
import { useSyncExternalStore } from 'react'
import { createMockFeed } from './mock/feed'
import type { Alert, Bar, FeedStatus, Overview, Period, Ticker } from './types'

export interface SymbolMeta {
  symbol: string
  price_precision: number
}

export interface Snapshot {
  status: FeedStatus
  /** Cảnh báo mặc định, mới nhất đứng đầu. */
  alerts: Alert[]
  /** Phút mở của nến 1 phút đã đóng gần nhất; đổi mỗi phút, dùng để tải lại số liệu theo phút. */
  closed_ms: number
}

export interface Feed {
  subscribe(listener: () => void): () => void
  getSnapshot(): Snapshot
  symbols(): SymbolMeta[]
  /** Nến cũ trước mới sau, nến cuối có thể đang chạy. `before` lấy các nến mở trước mốc đó. */
  getBars(symbol: string, period: Period, options?: { before?: number; limit?: number }): Promise<Bar[]>
  /** Nhận nến đang chạy và nến vừa đóng của một cặp. Trả về hàm hủy đăng ký. */
  onBar(symbol: string, period: Period, listener: (bar: Bar) => void): () => void
  /** Nến 1 phút đã đóng của mọi cặp trong `minutes` phút gần nhất, cho lịch nhiệt. */
  getMarket(minutes: number): Promise<Record<string, Bar[]>>
  getOverview(): Promise<Overview>
  getTicker(symbol: string): Promise<Ticker>
}

export const feed: Feed = createMockFeed()

/** true khi màn đang chạy bằng dữ liệu giả lập; thanh trên hiện nhãn để không ai nhầm với thị trường thật. */
export const IS_MOCK = true

export function useFeed(): Snapshot {
  return useSyncExternalStore(feed.subscribe, feed.getSnapshot)
}
