import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { makeBar, T0 } from '@/test/bars'
import { createMemoryStorage } from '@/test/memoryStorage'
import { FeedError, MINUTE_MS, type ChartSettings, type RuleDraft } from '../types'
import { createAccountApi, type AccountApi, type MockStorage } from './account'
import { createMockFeed } from './feed'
import type { MockContext } from './shared'

const KEY = 'spikelens.mock.v1'
const PASSWORD = 'mat-khau-rat-bi-mat'

// `clock` là phút đã đóng gần nhất; Date.now() đi cùng để quy tắc mới bật tính theo cùng một đồng hồ.
let clock = T0
const publish = vi.fn()

function moveTo(minute: number) {
  clock = T0 + minute * MINUTE_MS
  vi.setSystemTime(clock + MINUTE_MS + 30_000)
}

const ctx: MockContext = {
  symbols: () => [{ symbol: 'BTCUSDT', price_precision: 2 }, { symbol: 'ETHUSDT', price_precision: 2 }],
  closedMs: () => clock,
  archiveStartMs: T0 - 1440 * MINUTE_MS,
  liveStartMs: T0 - 1440 * MINUTE_MS,
  archive: () => [],
  live: () => [],
  alerts: () => [],
  clusters: () => [],
  publish,
}

/** Đóng phút `minute` với một nến khớp mẫu "Chỉ lệnh mua lớn". */
function close(api: AccountApi, minute: number) {
  moveTo(Math.max(minute, (clock - T0) / MINUTE_MS))
  api.onMinuteClosed([
    makeBar({ window_start_ms: T0 + minute * MINUTE_MS, volume_z: 4, taker_buy_ratio: 0.8, avg_trade_size_ratio: 3 }),
  ])
}

const largeBuy: RuleDraft = {
  name: 'Chỉ lệnh mua lớn',
  join: 'and',
  conditions: [
    { metric: 'volume_z', op: '>=', value: 3 },
    { metric: 'taker_buy_ratio', op: '>=', value: 0.7 },
    { metric: 'avg_trade_size_ratio', op: '>=', value: 2 },
  ],
  scope: { type: 'symbols', symbols: ['BTCUSDT'] },
  cooldown_minutes: 5,
}

const drawings: ChartSettings = {
  drawings: [{ id: 'd1', tool: 'zone', points: [{ timestamp: T0, value: 100 }, { timestamp: T0 + MINUTE_MS, value: 101 }] }],
  indicators: { MA: { on: true, params: [5, 10] } },
}
const empty: ChartSettings = { drawings: [], indicators: null }

async function signedUp(storage: MockStorage = createMemoryStorage()) {
  const api = createAccountApi(ctx, storage)
  await api.signUp('an_trader', PASSWORD)
  return api
}

async function withRule(storage?: MockStorage, draft = largeBuy) {
  const api = await signedUp(storage)
  const rule = await api.saveRule(draft)
  await api.setRuleEnabled(rule.rule_id, true)
  return { api, rule }
}

const failure = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => expect.unreachable('phải bị từ chối'),
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(FeedError)
  return error as FeedError
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  moveTo(0)
  publish.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('đăng ký và đăng nhập', { timeout: 20_000 }, () => {
  test('đăng ký, đăng xuất, đăng nhập lại; mỗi lần đổi phiên đều báo màn đọc lại', async () => {
    const api = createAccountApi(ctx, createMemoryStorage())
    expect(api.session()).toBeNull()
    await expect(api.signUp('an_trader', PASSWORD)).resolves.toEqual({ username: 'an_trader' })
    expect(api.session()).toEqual({ username: 'an_trader' })
    expect(publish).toHaveBeenCalledTimes(1)
    await api.signOut()
    expect(api.session()).toBeNull()
    expect(publish).toHaveBeenCalledTimes(2)
    await expect(api.signIn('an_trader', PASSWORD)).resolves.toEqual({ username: 'an_trader' })
    expect(publish).toHaveBeenCalledTimes(3)
  })

  test('phiên còn sau khi tải lại, đăng xuất thì hết', async () => {
    const storage = createMemoryStorage()
    await signedUp(storage)
    const reloaded = createAccountApi(ctx, storage)
    expect(reloaded.session()).toEqual({ username: 'an_trader' })
    await reloaded.signOut()
    expect(createAccountApi(ctx, storage).session()).toBeNull()
  })

  test.each([['ab'], ['a'.repeat(33)], ['An'], ['an trader'], ['tên']])('tên %j không hợp lệ', async (name) => {
    const api = createAccountApi(ctx, createMemoryStorage())
    expect((await failure(api.signUp(name, PASSWORD))).code).toBe('invalid_input')
    expect(api.session()).toBeNull()
  })

  test('mật khẩu ít nhất 8 ký tự; tên như __proto__ vẫn dùng được', async () => {
    const storage = createMemoryStorage()
    const api = createAccountApi(ctx, storage)
    expect((await failure(api.signUp('an_trader', '1234567'))).code).toBe('invalid_input')
    await api.signUp('__proto__', '12345678')
    await api.signOut()
    await expect(createAccountApi(ctx, storage).signIn('__proto__', '12345678')).resolves.toEqual({ username: '__proto__' })
  })

  test('tên đã có người dùng; sai tên và sai mật khẩu cho cùng một câu', async () => {
    const api = await signedUp()
    await api.signOut()
    expect((await failure(api.signUp('an_trader', PASSWORD))).code).toBe('username_taken')
    const wrongName = await failure(api.signIn('khong_co', PASSWORD))
    const wrongPassword = await failure(api.signIn('an_trader', 'sai-mat-khau'))
    expect(wrongName.code).toBe('invalid_credentials')
    expect(wrongPassword.code).toBe('invalid_credentials')
    expect(wrongPassword.message).toBe(wrongName.message)
  })

  test('nơi lưu không bao giờ chứa mật khẩu gốc', async () => {
    const storage = createMemoryStorage()
    const setItem = vi.spyOn(storage, 'setItem')
    const api = await signedUp(storage)
    await api.changePassword(PASSWORD, 'mat-khau-moi-123')
    expect(storage.getItem(KEY)).toContain('an_trader')
    for (const [, value] of setItem.mock.calls) {
      expect(value).not.toContain(PASSWORD)
      expect(value).not.toContain('mat-khau-moi-123')
    }
  })

  test('nội dung lưu không đọc được thì coi như chưa có tài khoản', async () => {
    const storage = createMemoryStorage()
    storage.setItem(KEY, 'không phải JSON')
    const api = createAccountApi(ctx, storage)
    expect(api.session()).toBeNull()
    expect((await failure(api.signIn('an_trader', PASSWORD))).code).toBe('invalid_credentials')
    await expect(api.signUp('an_trader', PASSWORD)).resolves.toEqual({ username: 'an_trader' })
  })

  test('không có crypto.subtle thì nói rõ phải mở bằng localhost hoặc HTTPS', async () => {
    const real = globalThis.crypto
    vi.stubGlobal('crypto', {
      getRandomValues: real.getRandomValues.bind(real),
      randomUUID: real.randomUUID.bind(real),
    })
    const api = createAccountApi(ctx, createMemoryStorage())
    for (const call of [api.signUp('an_trader', PASSWORD), api.signIn('an_trader', PASSWORD)])
      await expect(call).rejects.toThrow(/localhost|HTTPS/)
  })

  test('khách gọi việc cần tài khoản đều bị từ chối', async () => {
    const api = createAccountApi(ctx, createMemoryStorage())
    const calls = [
      () => api.changePassword(PASSWORD, PASSWORD),
      () => api.getAccount(),
      () => api.getRules(),
      () => api.saveRule(largeBuy),
      () => api.setRuleEnabled('x', true),
      () => api.deleteRule('x'),
      () => api.backtestRule(largeBuy),
      () => api.getChartSettings('BTCUSDT'),
      () => api.saveChartSettings('BTCUSDT', empty),
    ]
    for (const call of calls) expect((await failure(call())).code).toBe('unauthenticated')
    expect(api.myAlerts()).toEqual([])
  })

  test('đổi mật khẩu cần mật khẩu hiện tại và mật khẩu mới đủ dài', async () => {
    const api = await signedUp()
    await failure(api.changePassword('sai-mat-khau', 'mat-khau-moi-123'))
    expect((await failure(api.changePassword(PASSWORD, 'ngan'))).code).toBe('invalid_input')
    await api.changePassword(PASSWORD, 'mat-khau-moi-123')
    await api.signOut()
    await failure(api.signIn('an_trader', PASSWORD))
    await expect(api.signIn('an_trader', 'mat-khau-moi-123')).resolves.toEqual({ username: 'an_trader' })
  })
})

describe('quy tắc', { timeout: 20_000 }, () => {
  test('quy tắc mới đang tắt; sửa giữ trạng thái; xóa thì mất', async () => {
    const api = await signedUp()
    const rule = await api.saveRule(largeBuy)
    expect(rule).toMatchObject({ ...largeBuy, enabled: false })
    await api.setRuleEnabled(rule.rule_id, true)
    const edited = await api.saveRule({ ...largeBuy, name: 'Tên mới' }, rule.rule_id)
    expect(edited).toMatchObject({ rule_id: rule.rule_id, name: 'Tên mới', enabled: true })
    expect(await api.getRules()).toEqual([edited])
    await api.deleteRule(rule.rule_id)
    expect(await api.getRules()).toEqual([])
    expect((await failure(api.saveRule(largeBuy, rule.rule_id))).code).toBe('not_found')
    expect((await failure(api.setRuleEnabled('khong-co', true))).code).toBe('not_found')
  })

  test('bản nháp sai bị từ chối', async () => {
    const api = await signedUp()
    expect((await failure(api.saveRule({ ...largeBuy, name: ' ' }))).code).toBe('invalid_input')
    expect(await api.getRules()).toEqual([])
  })

  test('quy tắc bật thứ 11 bị từ chối', async () => {
    const api = await signedUp()
    const ids: string[] = []
    for (let i = 0; i < 11; i++) ids.push((await api.saveRule({ ...largeBuy, name: `Quy tắc ${i}` })).rule_id)
    expect(new Set(ids).size).toBe(11)
    for (const id of ids.slice(0, 10)) await api.setRuleEnabled(id, true)
    expect((await failure(api.setRuleEnabled(ids[10], true))).code).toBe('rule_limit')
    await expect(api.getAccount()).resolves.toMatchObject({ rules_total: 11, rules_enabled: 10 })
  })

  test('chạy thử trả về đủ ba mốc', async () => {
    const api = await signedUp()
    const result = await api.backtestRule(largeBuy)
    expect(result.alerts).toBe(0)
    expect(result.returns.map((d) => d.horizon)).toEqual([5, 15, 60])
  })
})

describe('cảnh báo của tôi', { timeout: 20_000 }, () => {
  test('AT-05: chỉ chủ quy tắc thấy, kể cả khi nến khớp lúc người khác đang đăng nhập', async () => {
    const storage = createMemoryStorage()
    const { api, rule } = await withRule(storage)
    close(api, 2)
    expect(api.myAlerts()).toMatchObject([
      { rule_id: rule.rule_id, rule_name: 'Chỉ lệnh mua lớn', symbol: 'BTCUSDT', event_time_ms: T0 + 2 * MINUTE_MS },
    ])

    await api.signOut()
    expect(api.myAlerts()).toEqual([])
    await api.signUp('binh', PASSWORD)
    close(api, 10)
    expect(api.myAlerts()).toEqual([])
    await api.signOut()
    await api.signIn('an_trader', PASSWORD)
    expect(api.myAlerts().map((a) => a.event_time_ms)).toEqual([T0 + 10 * MINUTE_MS, T0 + 2 * MINUTE_MS])
  })

  test('AT-07: hai nến liền nhau cùng khớp chỉ cho một cảnh báo', async () => {
    const { api } = await withRule()
    close(api, 2)
    close(api, 3)
    expect(api.myAlerts()).toHaveLength(1)
    close(api, 7)
    expect(api.myAlerts()).toHaveLength(2)
  })

  test('quy tắc đang tắt và cặp ngoài phạm vi không báo', async () => {
    const { api, rule } = await withRule(undefined, { ...largeBuy, scope: { type: 'symbols', symbols: ['ETHUSDT'] } })
    close(api, 2)
    expect(api.myAlerts()).toEqual([])
    await api.saveRule(largeBuy, rule.rule_id)
    await api.setRuleEnabled(rule.rule_id, false)
    close(api, 20)
    expect(api.myAlerts()).toEqual([])
  })

  test('nến trước lúc bật hoặc sửa không sinh cảnh báo', async () => {
    const { api, rule } = await withRule()
    close(api, -10)
    expect(api.myAlerts()).toEqual([])
    moveTo(30)
    await api.saveRule({ ...largeBuy, name: 'Đã sửa' }, rule.rule_id)
    close(api, 20)
    expect(api.myAlerts()).toEqual([])
    close(api, 32)
    expect(api.myAlerts()).toHaveLength(1)
  })

  test('sửa hoặc xóa quy tắc không đổi cảnh báo đã phát', async () => {
    const { api, rule } = await withRule()
    close(api, 2)
    const before = structuredClone(api.myAlerts())
    await api.saveRule({ ...largeBuy, name: 'Tên khác' }, rule.rule_id)
    expect(api.myAlerts()).toEqual(before)
    await api.deleteRule(rule.rule_id)
    expect(api.myAlerts()).toEqual(before)
  })

  test('tải lại trang: phút cũ chạy lại không trùng, phút bỏ lỡ được bù', async () => {
    const storage = createMemoryStorage()
    const { api } = await withRule(storage)
    close(api, 2)
    moveTo(20)
    const reloaded = createAccountApi(ctx, storage)
    for (const minute of [2, 9, 15]) close(reloaded, minute)
    expect(reloaded.myAlerts().map((a) => a.event_time_ms)).toEqual([15, 9, 2].map((m) => T0 + m * MINUTE_MS))
  })

  test('giữ 500 cảnh báo mới nhất', async () => {
    const { api } = await withRule(undefined, { ...largeBuy, cooldown_minutes: 1 })
    for (let minute = 2; minute < 512; minute++) close(api, minute)
    expect(api.myAlerts()).toHaveLength(500)
    expect(api.myAlerts()[0].event_time_ms).toBe(T0 + 511 * MINUTE_MS)
  })
})

describe('bản vẽ và nơi lưu', { timeout: 20_000 }, () => {
  test('AT-12: lưu theo tài khoản và cặp, còn nguyên sau đăng xuất và tải lại', async () => {
    const storage = createMemoryStorage()
    const api = await signedUp(storage)
    await expect(api.getChartSettings('BTCUSDT')).resolves.toEqual(empty)
    await api.saveChartSettings('BTCUSDT', drawings)
    await api.signOut()
    await api.signUp('binh', PASSWORD)
    await expect(api.getChartSettings('BTCUSDT')).resolves.toEqual(empty)
    await api.signOut()

    const reloaded = createAccountApi(ctx, storage)
    await reloaded.signIn('an_trader', PASSWORD)
    await expect(reloaded.getChartSettings('BTCUSDT')).resolves.toEqual(drawings)
    await expect(reloaded.getChartSettings('ETHUSDT')).resolves.toEqual(empty)
    await expect(reloaded.getAccount()).resolves.toMatchObject({ username: 'an_trader', drawings_total: 1 })
  })

  test('không ghi được thì việc của người dùng báo lỗi', async () => {
    const storage = createMemoryStorage()
    const api = await signedUp(storage)
    const rule = await api.saveRule(largeBuy)
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('hết chỗ')
    })
    await expect(api.saveRule({ ...largeBuy, name: 'Thứ hai' })).rejects.toThrow()
    await expect(api.setRuleEnabled(rule.rule_id, true)).rejects.toThrow()
    await expect(api.saveChartSettings('BTCUSDT', drawings)).rejects.toThrow()
    await expect(api.getRules()).resolves.toEqual([rule])
    await expect(api.getChartSettings('BTCUSDT')).resolves.toEqual(empty)
  })
})

describe('qua nguồn giả lập', { timeout: 20_000 }, () => {
  const realTimeout = globalThis.setTimeout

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

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 11, 26, 12, 0, 30))
  })

  test('mặc định lưu vào localStorage', async () => {
    const storage = createMemoryStorage()
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('localStorage', storage)
    await settle(createMockFeed().signUp('an_trader', PASSWORD))
    expect(storage.getItem(KEY)).toContain('an_trader')
  })

  test('AT-10: mất mạng 2 phút rồi nối lại, cảnh báo riêng của hai phút đó có đủ và không trùng', async () => {
    const network = { onLine: true }
    vi.stubGlobal('navigator', network)
    const feed = createMockFeed({ storage: createMemoryStorage() })
    await settle(feed.signUp('an_trader', PASSWORD))
    const rule = await settle(
      feed.saveRule({ ...largeBuy, conditions: [{ metric: 'volume_z', op: '>=', value: -1000 }], cooldown_minutes: 1 }),
    )
    await settle(feed.setRuleEnabled(rule.rule_id, true))
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS)
    expect(feed.getSnapshot().session).toEqual({ username: 'an_trader' })
    expect(feed.getSnapshot().my_alerts.length).toBeGreaterThan(0)

    const lost = feed.getSnapshot().closed_ms
    network.onLine = false
    await vi.advanceTimersByTimeAsync(2 * MINUTE_MS)
    network.onLine = true
    await vi.advanceTimersByTimeAsync(2_000)

    const times = feed.getSnapshot().my_alerts.map((a) => a.event_time_ms)
    expect(times).toContain(lost + MINUTE_MS)
    expect(times).toContain(lost + 2 * MINUTE_MS)
    expect(new Set(times).size).toBe(times.length)
  })
})
