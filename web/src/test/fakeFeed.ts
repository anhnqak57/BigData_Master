// Thay cho src/lib/feed.ts trong kiểm thử giao diện:
//   vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))
// Chỉ được import kiểu từ '@/lib/feed', nếu không mock sẽ tự gọi lại chính nó.
import { act } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { vi, type Mocked } from 'vitest'
import type { Feed, Snapshot } from '@/lib/feed'
import { T0 } from './bars'

type AddedMethod =
  | 'getModels' | 'getClusters' | 'getSpikeStats' | 'getSpikeEvents' | 'getSimilarSpikes' | 'getVolumeBaseline'
  | 'signUp' | 'signIn' | 'signOut' | 'changePassword' | 'getAccount' | 'getRules' | 'saveRule' | 'setRuleEnabled'
  | 'deleteRule' | 'backtestRule' | 'getChartSettings' | 'saveChartSettings'

// Exclude và Omit: phần nào hợp đồng thật đã có thì kiểu thật được dùng, phần còn thiếu mới dùng kiểu lỏng.
type AddedState = { session: { username: string } | null; my_alerts: any[] }
type FullSnapshot = Snapshot & Omit<AddedState, keyof Snapshot>
type FullFeed = Omit<Feed, 'getSnapshot'> & { getSnapshot(): FullSnapshot } &
  Record<Exclude<AddedMethod, keyof Feed>, (...args: any[]) => Promise<any>>

export const IS_MOCK = true

const initialSnapshot: FullSnapshot = {
  status: { state: 'live', last_event_ms: T0 },
  alerts: [],
  closed_ms: T0,
  session: null,
  my_alerts: [],
}
let snapshot = initialSnapshot
const listeners = new Set<() => void>()

const SYMBOLS = [
  { symbol: 'BTCUSDT', price_precision: 2 },
  { symbol: 'ETHUSDT', price_precision: 2 },
  { symbol: 'SOLUSDT', price_precision: 3 },
]

const emptyReturns = () =>
  ([5, 15, 60] as const).map((horizon) => ({ horizon, count: 0, mean_pct: null, up_ratio: null, bins: [] }))

const session = async (username: string) => ({ username })

const rule = {
  rule_id: 'r1',
  name: 'Quy tắc thử',
  join: 'and' as const,
  conditions: [{ metric: 'volume_z' as const, op: '>=' as const, value: 3 }],
  scope: { type: 'symbols' as const, symbols: ['BTCUSDT'] },
  cooldown_minutes: 5,
  enabled: false,
  created_ms: T0,
}

export const feed: Mocked<FullFeed> = {
  subscribe: vi.fn<FullFeed['subscribe']>((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }),
  getSnapshot: vi.fn<FullFeed['getSnapshot']>(() => snapshot),
  symbols: vi.fn<FullFeed['symbols']>(() => SYMBOLS),
  getBars: vi.fn<FullFeed['getBars']>(async () => []),
  onBar: vi.fn<FullFeed['onBar']>(() => () => {}),
  getMarket: vi.fn<FullFeed['getMarket']>(async () => ({})),
  getOverview: vi.fn<FullFeed['getOverview']>(async () => {
    const overview = {
      alerts_today: 0,
      alerts_yesterday: null,
      spikes_today: 0,
      hottest: null,
      quote_volume_24h: 0,
      quote_volume_prev_24h: null,
      whales_1h: 0,
      whales_prev_1h: 0,
    }
    return overview
  }),
  getTicker: vi.fn<FullFeed['getTicker']>(async (symbol) => ({
    symbol,
    last: 100,
    change_pct_24h: 0,
    high_24h: 100,
    low_24h: 100,
    quote_volume_24h: 0,
  })),
  getModels: vi.fn<FullFeed['getModels']>(async () => []),
  getClusters: vi.fn<FullFeed['getClusters']>(async () => []),
  getSpikeStats: vi.fn<FullFeed['getSpikeStats']>(async () => ({
    total: 0,
    by_weekday_hour: Array.from({ length: 7 }, () => Array<number>(24).fill(0)),
    by_symbol: SYMBOLS.map(({ symbol }) => ({ symbol, count: 0 })),
    returns: [
      ...(['buy', 'sell', 'mixed'] as const).map((value) => ({ by: 'direction' as const, value, horizons: emptyReturns() })),
      ...(['large_orders', 'crowd'] as const).map((value) => ({ by: 'kind' as const, value, horizons: emptyReturns() })),
    ],
    data_from_ms: T0 - 30 * 86_400_000,
    data_to_ms: T0,
  })),
  getSpikeEvents: vi.fn<FullFeed['getSpikeEvents']>(async () => ({ total: 0, events: [] })),
  getSimilarSpikes: vi.fn<FullFeed['getSimilarSpikes']>(async () => emptyReturns()),
  getVolumeBaseline: vi.fn<FullFeed['getVolumeBaseline']>(async () =>
    Array.from({ length: 24 }, (_, hour_utc) => ({ hour_utc, median: 0, p95: 0 })),
  ),
  signUp: vi.fn<FullFeed['signUp']>(session),
  signIn: vi.fn<FullFeed['signIn']>(session),
  signOut: vi.fn<FullFeed['signOut']>(async () => {}),
  changePassword: vi.fn<FullFeed['changePassword']>(async () => {}),
  getAccount: vi.fn<FullFeed['getAccount']>(async () => ({
    username: 'tester',
    created_ms: T0,
    rules_total: 0,
    rules_enabled: 0,
    drawings_total: 0,
  })),
  getRules: vi.fn<FullFeed['getRules']>(async () => []),
  saveRule: vi.fn<FullFeed['saveRule']>(async (draft, ruleId = rule.rule_id) => ({ ...rule, ...draft, rule_id: ruleId })),
  setRuleEnabled: vi.fn<FullFeed['setRuleEnabled']>(async (rule_id, enabled) => ({ ...rule, rule_id, enabled })),
  deleteRule: vi.fn<FullFeed['deleteRule']>(async () => {}),
  backtestRule: vi.fn<FullFeed['backtestRule']>(async () => ({
    from_ms: T0 - 30 * 86_400_000,
    to_ms: T0,
    alerts: 0,
    returns: emptyReturns(),
  })),
  getChartSettings: vi.fn<FullFeed['getChartSettings']>(async () => ({ drawings: [], indicators: null })),
  saveChartSettings: vi.fn<FullFeed['saveChartSettings']>(async () => {}),
}

/** Đổi một phần snapshot và báo các màn đang đăng ký vẽ lại. */
export function setSnapshot(patch: Partial<FullSnapshot>): void {
  snapshot = { ...snapshot, ...patch }
  act(() => listeners.forEach((listener) => listener()))
}

/** Gọi trong `beforeEach`: trả mọi hàm và snapshot về mặc định. */
export function resetFeed(): void {
  for (const fn of Object.values(feed)) fn.mockReset()
  snapshot = initialSnapshot
  listeners.clear()
}

export function useFeed(): FullSnapshot {
  return useSyncExternalStore(feed.subscribe, feed.getSnapshot)
}
