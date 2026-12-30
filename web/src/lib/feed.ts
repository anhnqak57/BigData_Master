import { useSyncExternalStore } from 'react'
import { createHttpFeed } from './httpFeed'
import type {
  AccountInfo, Alert, BacktestResult, Bar, ChartSettings, CoinCluster, Direction, FeedStatus, ModelInfo, Overview, Period,
  ReturnDistribution, RuleAlert, RuleDraft, Session, SpikeKind, SpikePage, SpikeQuery, SpikeStats, Ticker, UserRule,
  VolumeBaselineHour,
} from './types'

export interface SymbolMeta {
  symbol: string
  price_precision: number
}

export interface Snapshot {
  trades?: { symbol: string; id: number; ts: number; side: string; qty: number; price: number }[]
  markets?: { symbol: string; prices: number[]; first: number | null; last_ms: number | null }[]
  status: FeedStatus
  /** Cảnh báo mặc định, mới nhất đứng đầu. */
  alerts: Alert[]
  /** Phút mở của nến 1 phút đã đóng gần nhất; đổi mỗi phút, dùng để tải lại số liệu theo phút. */
  closed_ms: number
  session: Session | null
  /** Cảnh báo từ quy tắc của người đang đăng nhập, mới nhất đứng đầu; rỗng với khách. */
  my_alerts: RuleAlert[]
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
  /** Các phiên bản đang dùng; rỗng khi chưa có mô hình. */
  getModels(): Promise<ModelInfo[]>
  getClusters(): Promise<CoinCluster[]>
  /** `utcOffsetMinutes` là múi giờ để chia thứ và giờ, ví dụ 420 cho UTC+7. */
  getSpikeStats(query: SpikeQuery, utcOffsetMinutes: number): Promise<SpikeStats>
  getSpikeEvents(query: SpikeQuery, page: { offset: number; limit: number }): Promise<SpikePage>
  /** Diễn biến giá sau các đột biến cùng cặp, hướng và kiểu trong 30 ngày trước `before_ms`. */
  getSimilarSpikes(target: { symbol: string; direction: Direction; kind: SpikeKind; before_ms: number }): Promise<ReturnDistribution[]>
  getVolumeBaseline(symbol: string): Promise<VolumeBaselineHour[]>
  signUp(username: string, password: string): Promise<Session>
  signIn(username: string, password: string): Promise<Session>
  signOut(): Promise<void>
  // Từ đây xuống, cùng changePassword, reject bằng FeedError('unauthenticated') khi chưa đăng nhập.
  changePassword(current: string, next: string): Promise<void>
  getAccount(): Promise<AccountInfo>
  getRules(): Promise<UserRule[]>
  /** Không có `ruleId` thì tạo mới ở trạng thái đang tắt. Sửa thì giữ trạng thái bật, tắt. */
  saveRule(draft: RuleDraft, ruleId?: string): Promise<UserRule>
  setRuleEnabled(ruleId: string, enabled: boolean): Promise<UserRule>
  deleteRule(ruleId: string): Promise<void>
  backtestRule(draft: RuleDraft): Promise<BacktestResult>
  getChartSettings(symbol: string): Promise<ChartSettings>
  saveChartSettings(symbol: string, settings: ChartSettings): Promise<void>
}

export const IS_MOCK = import.meta.env.MODE === 'test' || import.meta.env.MODE === 'demo'

export const feed: Feed = IS_MOCK
  ? (await import('./mock/feed')).createMockFeed({ models: !new URLSearchParams(location.search).has('no-models') })
  : createHttpFeed()

export function useFeed(): Snapshot {
  return useSyncExternalStore(feed.subscribe, feed.getSnapshot)
}
