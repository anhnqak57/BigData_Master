import type { Feed, Snapshot, SymbolMeta } from './feed'
import { returnsOf, SIMILAR_WINDOW_MS, statistics } from './history'
import { FeedError, MINUTE_MS, type Alert, type Bar, type CoinCluster, type ModelInfo, type Period,
  type Session, type SpikeEvent, type SpikeQuery, type Ticker, type VolumeBaselineHour } from './types'

type State = { now: number; closed_ms: number; live: boolean; last_event_ms: number | null; alerts: Alert[]; markets: NonNullable<Snapshot['markets']>; trades: Snapshot['trades'] }
type ModelRow = Pick<ModelInfo, 'version'> & {
  name: ModelInfo['id']; trained_at: string; metrics: ModelInfo['metrics'] & { baseline_rmse?: number }
}
type ClusterRow = Pick<CoinCluster, 'symbol' | 'cluster' | 'spikes_per_day'> & { volatility: number; mean_volume: number }
const PRECISION: Record<string, number> = { BNBUSDT: 2, BTCUSDT: 2, ETHUSDT: 2, SOLUSDT: 2, DOGEUSDT: 5, SHIBUSDT: 8, PEPEUSDT: 8 }

export async function request<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch('/api/v1/' + path, {
    method, signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', 'X-Spikelens': '1' }, body: JSON.stringify(body),
  })
  if (!response.ok) {
    const detail = (await response.json().catch(() => null))?.detail
    throw new FeedError(response.status === 401 ? 'unauthenticated' : 'invalid_input',
      typeof detail === 'string' ? detail : 'Không thể tải dữ liệu.')
  }
  return response.json()
}

export async function rows<T>(path: string): Promise<T[]> {
  return (await request<{ data: T[] }>(path)).data
}

async function unavailable(): Promise<never> {
  throw new FeedError('not_found', 'Tính năng chưa được hỗ trợ.')
}

export function createHttpFeed(): Feed {
  let snapshot: Snapshot = {
    status: { state: 'connecting', last_event_ms: null }, alerts: [], session: null, my_alerts: [], closed_ms: 0,
  }
  let symbols: SymbolMeta[] = []
  const listeners = new Set<() => void>()
  const subscriptions = new Map<string, Set<(bar: Bar) => void>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let polling = false
  let sessionVersion = 0

  function publish(change: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...change }
    listeners.forEach((listener) => listener())
  }

  async function session() {
    try {
      return await request<Session | null>('account/session')
    } catch (error) {
      if (error instanceof FeedError && error.code === 'unauthenticated') return null
      throw error
    }
  }

  async function bars(symbol: string, interval: Period, { before, limit = 160 }: { before?: number; limit?: number } = {}) {
    const cursor = before === undefined ? '' : '&before=' + before
    return request<Bar[]>('dashboard/bars?symbol=' + symbol + '&interval=' + interval + '&limit=' + limit + cursor)
  }

  async function poll() {
    if (polling) return
    polling = true
    try {
      const version = sessionVersion
      const [state, user] = await Promise.all([
        request<State>('dashboard/snapshot'),
        !snapshot.closed_ms || snapshot.session ? session() : null,
      ])
      symbols = state.markets.map(({ symbol }) => ({ symbol, price_precision: PRECISION[symbol] ?? 4 }))
      const closed = state.closed_ms
      publish({
        session: version === sessionVersion ? user : snapshot.session, markets: state.markets, trades: state.trades,
        alerts: state.alerts, closed_ms: closed,
        status: { state: state.live ? 'live' : 'offline', last_event_ms: state.last_event_ms },
      })
      await Promise.all([...subscriptions].map(async ([key, callbacks]) => {
        const [symbol, interval] = key.split('/')
        for (const bar of await bars(symbol, interval as Period, { limit: 2 })) {
          callbacks.forEach((callback) => callback(bar))
        }
      }))
    } catch {
      publish({ status: { ...snapshot.status, state: 'error' } })
    } finally {
      polling = false
      if (listeners.size) timer = setTimeout(poll, 3000)
    }
  }

  // Bảng phân trang và thống kê cùng bộ lọc dùng chung một lần tải.
  let cached: { path: string; promise: Promise<SpikeEvent[]> } | undefined
  async function events(query: SpikeQuery) {
    const path = 'dashboard/events?from_ms=' + query.from_ms + '&to_ms=' + query.to_ms +
      (query.symbol ? '&symbol=' + query.symbol : '')
    if (cached?.path !== path) {
      cached = { path, promise: request<SpikeEvent[]>(path).catch((error) => {
        if (cached?.path === path) cached = undefined
        throw error
      }) }
    }
    const items = await cached.promise
    return query.direction ? items.filter((e) => e.direction === query.direction) : items
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) void poll()
      return () => {
        listeners.delete(listener)
        if (!listeners.size) clearTimeout(timer)
      }
    },
    getSnapshot: () => snapshot,
    symbols: () => symbols,
    getBars: bars,
    onBar(symbol, period, listener) {
      const key = symbol + '/' + period
      const callbacks = subscriptions.get(key) ?? new Set()
      subscriptions.set(key, callbacks)
      callbacks.add(listener)
      return () => {
        callbacks.delete(listener)
        if (!callbacks.size) subscriptions.delete(key)
      }
    },
    getMarket: (minutes) => request('dashboard/market?minutes=' + minutes + '&before=' + (snapshot.closed_ms + MINUTE_MS)),
    getOverview: () => request('dashboard/overview?offset=' + -new Date().getTimezoneOffset()),
    async getTicker(symbol) {
      const ticker = await request<Ticker | null>('dashboard/ticker?symbol=' + symbol)
      if (!ticker) throw new Error('Chưa có giao dịch')
      return ticker
    },
    async getModels() {
      return (await rows<ModelRow>('models')).map(({ name, version, metrics, trained_at }) => ({
        id: name, version, trained_at_ms: Date.parse(trained_at), metrics, baseline_rmse: metrics.baseline_rmse ?? null,
      }))
    },
    async getClusters() {
      return (await rows<ClusterRow>('clusters')).filter((c) => symbols.some((s) => s.symbol === c.symbol))
        .map((c) => ({ ...c, return_std_pct: c.volatility, avg_quote_volume: c.mean_volume }))
    },
    async getSpikeStats(query, offset) {
      const items = await events(query)
      return statistics(items, offset, symbols, items.at(-1)?.window_start_ms ?? query.from_ms,
        items[0]?.window_start_ms ?? query.to_ms)
    },
    async getSpikeEvents(query, { offset, limit }) {
      const items = await events(query)
      return { total: items.length, events: items.slice(offset, offset + limit) }
    },
    async getSimilarSpikes({ symbol, direction, kind, before_ms }) {
      const items = await events({ symbol, direction, from_ms: Math.max(0, before_ms - SIMILAR_WINDOW_MS), to_ms: before_ms })
      return returnsOf(items.filter((item) => item.kind === kind))
    },
    async getVolumeBaseline(symbol) {
      return (await rows<VolumeBaselineHour & { hour_of_day: number }>('volume-baseline?symbol=' + symbol))
        .map((item) => ({ ...item, hour_utc: item.hour_of_day }))
    },
    async signIn(username, password) {
      const user = await request<Session>('account/login', { username, password })
      sessionVersion++
      publish({ session: user })
      return user
    },
    async signOut() {
      await request('account/logout', {})
      sessionVersion++
      publish({ session: null })
    },
    changePassword: (current, next) => request('account/password', { current, next }),
    getAccount: () => request('account'),
    getChartSettings: (symbol) => request('account/chart/' + symbol),
    saveChartSettings: (symbol, value) => request('account/chart/' + symbol, value, 'PUT'),
    signUp: unavailable, getRules: unavailable, saveRule: unavailable, setRuleEnabled: unavailable,
    deleteRule: unavailable, backtestRule: unavailable,
  }
}
