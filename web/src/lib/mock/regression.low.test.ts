// Test hồi quy cho các lỗi mức thấp của nguồn giả lập: QA1-3, QA1-4, QA2-9, QA3-2.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryStorage } from '@/test/memoryStorage'
import type { Feed } from '../feed'
import { FeedError, type Alert, type AlertType, type RuleAlert } from '../types'
import { createMockFeed } from './feed'

// Ghi lại số cụm mà phần tài khoản thấy ở mỗi phút đóng; mọi hành vi khác giữ nguyên.
const clusterCounts = vi.hoisted((): number[] => [])
vi.mock('./account', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./account')>()
  const createAccountApi: typeof actual.createAccountApi = (ctx, storage, memberSinceMs) => {
    const api = actual.createAccountApi(ctx, storage, memberSinceMs)
    return {
      ...api,
      onMinuteClosed(bars) {
        clusterCounts.push(ctx.clusters().length)
        api.onMinuteClosed(bars)
      },
    }
  }
  return { ...actual, createAccountApi }
})

const realTimeout = globalThis.setTimeout
const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const LIVE_WINDOW_MS = 48 * HOUR_MS
const COOLDOWN_MS = 5 * MINUTE_MS

/** Chạy đồng hồ giả cho tới khi lời gọi trả lời. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let done = false
  const mark = () => void (done = true)
  promise.then(mark, mark)
  while (!done) {
    await new Promise((resolve) => realTimeout(resolve, 5))
    if (!done) await vi.advanceTimersByTimeAsync(200)
  }
  return promise
}

/** Đóng trang đang mở (nếu có) rồi mở trang mới lúc `ms`. */
function openAt(ms: number, storage = createMemoryStorage(), models = true): Feed {
  vi.clearAllTimers()
  vi.setSystemTime(ms)
  return createMockFeed({ storage, models })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
  clusterCounts.length = 0
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Các cặp mốc liền nhau (theo thời gian) cách nhau chưa đủ 5 phút. */
function tooClose(times: number[]): string[] {
  const sorted = [...times].sort((a, b) => a - b)
  const iso = (ms: number) => new Date(ms).toISOString()
  return sorted.flatMap((ms, i) => (i && ms - sorted[i - 1] < COOLDOWN_MS ? [`${iso(sorted[i - 1])} và ${iso(ms)}`] : []))
}

describe('QA1-3: cooldown qua mối nối giữa kho và cửa sổ trực tiếp', { timeout: 60_000 }, () => {
  test('đột biến khối lượng: sự kiện của LINKUSDT cách nhau ít nhất 5 phút', async () => {
    const feed = openAt(Date.parse('2026-12-17T13:01:30Z'))
    const { events } = await settle(
      feed.getSpikeEvents({ from_ms: 0, to_ms: Date.now(), symbol: 'LINKUSDT' }, { offset: 0, limit: 10_000 }),
    )
    const times = events.map((event) => event.window_start_ms)
    // Sửa bằng cách bỏ cả cụm sự kiện quanh mối nối cũng là sai.
    const seam = Date.parse('2026-12-15T13:01:00Z')
    expect(times.filter((ms) => Math.abs(ms - seam) < 10 * MINUTE_MS).length).toBeGreaterThan(0)
    expect(tooClose(times)).toEqual([])
  })

  // Kho không công bố cảnh báo giá và cá voi, nên phần trước mối nối lấy từ một trang mở sớm hơn 30 phút.
  const SEAMS: [AlertType, string, string][] = [
    ['PRICE_SPIKE', 'BTCUSDT', '2026-12-17T01:23:00Z'],
    ['WHALE', 'BTCUSDT', '2026-12-07T21:25:00Z'],
  ]

  /** Cảnh báo người dùng thấy ở trang mở sớm và ở trang có cửa sổ trực tiếp bắt đầu đúng `seam`. */
  function loads(seam: number): { early: Alert[]; late: Alert[] } {
    const early = openAt(seam - 30 * MINUTE_MS + LIVE_WINDOW_MS + 30_000).getSnapshot().alerts
    const late = openAt(seam + LIVE_WINDOW_MS + 30_000).getSnapshot().alerts
    return { early, late }
  }

  test.each(SEAMS)('%s của %s: trang mở lại không báo lặp cảnh báo ngay trước mối nối', (type, symbol, iso) => {
    const seam = Date.parse(iso)
    const { early, late } = loads(seam)
    const near = (alerts: Alert[]) =>
      alerts
        .filter((a) => a.alert_type === type && a.symbol === symbol && Math.abs(a.event_time_ms - seam) < 10 * MINUTE_MS)
        .map((a) => a.event_time_ms)
    const before = near(early).filter((ms) => ms < seam)
    expect(before.length).toBeGreaterThan(0)
    expect(tooClose([...before, ...near(late).filter((ms) => ms >= seam)])).toEqual([])
  })

  test.each(SEAMS)('%s của %s: ngoài vùng mối nối hai trang thấy cùng cảnh báo', (_type, _symbol, iso) => {
    const seam = Date.parse(iso)
    const { early, late } = loads(seam)
    const after = (alerts: Alert[]) =>
      alerts
        .filter((a) => a.event_time_ms >= seam + 10 * MINUTE_MS && a.event_time_ms < seam + 6 * HOUR_MS)
        .map((a) => a.alert_id)
        .sort()
    expect(after(late).length).toBeGreaterThan(0)
    expect(after(late)).toEqual(after(early))
  })
})

describe('QA1-4: cụm coin có sẵn khi đóng bù các phút lúc khởi động', { timeout: 60_000 }, () => {
  test('mọi lần gọi onMinuteClosed lúc khởi động thấy đủ 16 cặp', () => {
    openAt(Date.UTC(2026, 11, 26, 12, 0, 30))
    expect(clusterCounts.length).toBeGreaterThan(0)
    expect(new Set(clusterCounts)).toEqual(new Set([16]))
  })

  test('không có mô hình thì không có cụm nào', () => {
    openAt(Date.UTC(2026, 11, 26, 12, 0, 30), createMemoryStorage(), false)
    expect(clusterCounts.length).toBeGreaterThan(0)
    expect(new Set(clusterCounts)).toEqual(new Set([0]))
  })
})

describe('QA2-9: chạy bù cả khoảng đóng trang dài hơn 48 giờ', { timeout: 180_000 }, () => {
  const ENABLED_AT = Date.UTC(2026, 11, 26, 1, 0, 30)

  /** Tài khoản có một quy tắc volume_z >= `z` trên 16 cặp; trả nơi lưu lúc vừa bật, trang đã đóng. */
  async function setUp(z: number) {
    const storage = createMemoryStorage()
    const feed = openAt(ENABLED_AT, storage)
    await settle(feed.signUp('an_trader', 'mat-khau-rat-bi-mat'))
    const symbols = feed.symbols().map((s) => s.symbol)
    const rule = await settle(
      feed.saveRule({
        name: 'Đột biến',
        join: 'and',
        conditions: [{ metric: 'volume_z', op: '>=', value: z }],
        scope: { type: 'symbols', symbols },
        cooldown_minutes: 5,
      }),
    )
    vi.setSystemTime(ENABLED_AT)
    await settle(feed.setRuleEnabled(rule.rule_id, true))
    return { storage, feed }
  }

  /** Cùng quy tắc: một lượt giữ trang mở `hours` giờ, một lượt đóng trang rồi mở lại. */
  async function compare(z: number, hours: number) {
    const later = ENABLED_AT + hours * HOUR_MS
    const kept = await setUp(z)
    vi.setSystemTime(later)
    await vi.advanceTimersByTimeAsync(1000)
    const open = kept.feed.getSnapshot().my_alerts
    const closed = await setUp(z)
    const reopened = openAt(later, closed.storage).getSnapshot().my_alerts
    return { open, reopened, storage: closed.storage, later }
  }

  // alert_id chứa mã quy tắc ngẫu nhiên nên so theo cặp và phút.
  const keys = (alerts: RuleAlert[]) => alerts.map((a) => `${a.symbol} ${new Date(a.event_time_ms).toISOString()}`).sort()
  const times = (alerts: RuleAlert[]) => alerts.map((a) => a.event_time_ms)
  const newestFirst = (list: number[]) => [...list].sort((a, b) => b - a)

  test.each([72, 120])('đóng trang %i giờ: đủ cảnh báo như trang luôn mở', async (hours) => {
    const { open, reopened } = await compare(5, hours)
    expect(open.length).toBeGreaterThan(0)
    expect(open.length).toBeLessThan(500)
    expect(keys(reopened)).toEqual(keys(open))
  })

  test('quá 500 cảnh báo: giữ 500 cái mới nhất, mới đứng đầu, mở lại lần nữa không lặp', async () => {
    const { open, reopened, storage, later } = await compare(2, 72)
    expect(open).toHaveLength(500)
    // So thời điểm: nhiều cặp cùng một phút thì cắt cái nào cũng đúng.
    expect(times(reopened)).toEqual(newestFirst(times(open)))
    expect(new Set(keys(reopened)).size).toBe(500)
    const again = openAt(later + HOUR_MS, storage).getSnapshot().my_alerts
    expect(times(again)).toEqual(newestFirst(times(again)))
    expect(new Set(keys(again)).size).toBe(500)
  })
})

describe('QA3-2: tài liệu lưu hỏng một phần', { timeout: 20_000 }, () => {
  const NOW = Date.UTC(2026, 11, 26, 2, 0, 30)

  const goodRule = {
    rule_id: 'r1',
    name: 'Lành',
    join: 'and',
    conditions: [{ metric: 'return_pct', op: '<=', value: -1.5 }],
    scope: { type: 'cluster', cluster: 'stable' },
    cooldown_minutes: 5,
    enabled: false,
    created_ms: 0,
  }
  const goodAlert = {
    alert_id: 'RULE|r1|BTCUSDT|0',
    rule_id: 'r1',
    rule_name: 'Lành',
    symbol: 'BTCUSDT',
    event_time_ms: NOW - HOUR_MS,
    metrics: { return_pct: -2 },
  }
  const goodDrawing = { id: 'd1', tool: 'zone', points: [{ timestamp: NOW - HOUR_MS, value: 100 }] }
  const goodIndicators = { MA: { on: true, params: [5, 10] } }

  const user = (username: string, part: { conditions?: unknown; metrics?: unknown; drawings?: unknown; indicators?: unknown } = {}) => ({
    username,
    password: { salt: '00', hash: '00' },
    created_ms: 0,
    rules: [{ ...goodRule, conditions: part.conditions ?? goodRule.conditions, since_ms: 0, last: {} }],
    alerts: [{ ...goodAlert, metrics: part.metrics ?? goodAlert.metrics }],
    charts: [
      {
        symbol: 'BTCUSDT',
        drawings: part.drawings ?? [goodDrawing],
        indicators: part.indicators === undefined ? goodIndicators : part.indicators,
      },
      { symbol: 'ETHUSDT', drawings: [], indicators: null },
    ],
  })

  const DAMAGED: [string, Parameters<typeof user>[1]][] = [
    ['điều kiện rỗng', { conditions: [{}] }],
    ['điều kiện thiếu value', { conditions: [{ metric: 'volume_z', op: '>=' }] }],
    ['chỉ số của cảnh báo là null', { metrics: { volume_z: null } }],
    ['drawings [null]', { drawings: [null] }],
    ['hình vẽ thiếu points', { drawings: [{ id: '1', tool: 'zone' }] }],
    ['indicators MA null', { indicators: { MA: null } }],
  ]

  /** Mở trang trên tài liệu có một tài khoản hỏng và một tài khoản lành, đang đăng nhập `session`. */
  function open(session: string, damage: Parameters<typeof user>[1]): Feed {
    const storage = createMemoryStorage()
    storage.setItem('spikelens.mock.v1', JSON.stringify({ session, users: [user('hong', damage), user('lanh')] }))
    return openAt(NOW, storage)
  }

  /** Kết quả của lời gọi; tài khoản bị bỏ thì lời gọi bị từ chối vì chưa đăng nhập, coi như không có gì. */
  async function read<T>(call: Promise<T>): Promise<T | undefined> {
    try {
      return await settle(call)
    } catch (error) {
      if (error instanceof FeedError && error.code === 'unauthenticated') return undefined
      throw error
    }
  }

  test.each(DAMAGED)('%s: không trả về phần hỏng', async (_name, damage) => {
    const feed = open('hong', damage)
    for (const rule of (await read(feed.getRules())) ?? [])
      for (const condition of rule.conditions)
        expect(condition).toMatchObject({ metric: expect.any(String), op: expect.any(String), value: expect.any(Number) })
    for (const alert of feed.getSnapshot().my_alerts)
      for (const value of Object.values(alert.metrics)) expect(value).toEqual(expect.any(Number))
    const chart = await read(feed.getChartSettings('BTCUSDT'))
    for (const drawing of chart?.drawings ?? [])
      expect(drawing).toMatchObject({ tool: expect.any(String), points: expect.any(Array) })
    for (const indicator of Object.values(chart?.indicators ?? {}))
      expect(indicator).toMatchObject({ on: expect.any(Boolean), params: expect.any(Array) })
  })

  test.each(DAMAGED)('%s: tài khoản lành bên cạnh vẫn đọc được nguyên vẹn', async (_name, damage) => {
    const feed = open('lanh', damage)
    expect(feed.getSnapshot().session).toEqual({ username: 'lanh' })
    expect(await settle(feed.getRules())).toEqual([goodRule])
    expect(feed.getSnapshot().my_alerts).toEqual([goodAlert])
    expect(await settle(feed.getChartSettings('BTCUSDT'))).toEqual({ drawings: [goodDrawing], indicators: goodIndicators })
    expect(await settle(feed.getChartSettings('ETHUSDT'))).toEqual({ drawings: [], indicators: null })
  })
})
