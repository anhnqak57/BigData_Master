// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { num } from '@/lib/format'
import { RULE_METRICS } from '@/lib/rules'
import { FeedError, type BacktestResult, type RuleDraft, type UserRule } from '@/lib/types'
import { T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { RuleEditor } from './RuleEditor'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

beforeEach(resetFeed)

const draft: RuleDraft = {
  name: 'Lệnh mua lớn',
  join: 'and',
  conditions: [{ metric: 'volume_z', op: '>=', value: 3 }],
  scope: { type: 'symbols', symbols: ['BTCUSDT'] },
  cooldown_minutes: 5,
}

const result: BacktestResult = {
  from_ms: T0 - 30 * 86_400_000,
  to_ms: T0,
  alerts: 47,
  returns: [
    { horizon: 5, count: 41, mean_pct: -0.12, up_ratio: 0.39, bins: [{ from_pct: -0.1, to_pct: 0, count: 41 }] },
    { horizon: 15, count: 43, mean_pct: 0.31, up_ratio: 0.61, bins: [{ from_pct: -0.2, to_pct: 0, count: 43 }] },
    { horizon: 60, count: 44, mean_pct: 0.78, up_ratio: 0.72, bins: [{ from_pct: -0.4, to_pct: 0, count: 44 }] },
  ],
}

function setup(patch: Partial<RuleDraft> = {}, rule: UserRule | null = null) {
  const onSaved = vi.fn()
  const initial = { ...draft, ...patch }
  render(<RuleEditor rule={rule} initial={initial} onSaved={onSaved} />)
  return { user: userEvent.setup(), onSaved, initial }
}

type User = ReturnType<typeof userEvent.setup>

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
const button = (name: string) => screen.getByRole('button', { name })
const save = (user: User) => user.click(button('Lưu quy tắc'))
const trial = (user: User) => user.click(button('Chạy thử 30 ngày'))
const page = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

async function replace(user: User, label: string, value: string) {
  await user.clear(field(label))
  await user.type(field(label), value)
}

async function pick(user: User, select: HTMLElement, option: RegExp | string) {
  await user.click(select)
  await user.click(await screen.findByRole('option', { name: option }))
}

/** Đặc tả không nói "Áp dụng cho" là danh sách chọn, nút chọn một hay thẻ, nên chấp nhận cả ba. */
async function chooseScope(user: User, name: string) {
  const select = screen.queryByRole('combobox', { name: 'Áp dụng cho' })
  if (select) await pick(user, select, name)
  else await user.click(screen.queryByRole('radio', { name }) ?? screen.getByRole('tab', { name }))
}

/** Chữ của title, dù là thuộc tính HTML hay phần tử <title> trong SVG. */
const titles = () =>
  [...document.querySelectorAll('[title], svg title')].map((node) => node.getAttribute('title') ?? node.textContent).join('\n')
const bar = (pattern: RegExp) => waitFor(() => expect(titles()).toMatch(pattern))

describe('RuleEditor: form', () => {
  test('hiện đúng quy tắc ban đầu kèm gợi ý của chỉ số', () => {
    setup()
    expect(field('Tên quy tắc').value).toBe('Lệnh mua lớn')
    expect(field('Ngưỡng 1').value).toBe('3')
    expect(field('Thời gian chờ (phút)').value).toBe('5')
    expect(screen.getByRole('combobox', { name: 'Chỉ số 1' }).textContent).toContain('volume_z')
    expect(screen.getByRole('combobox', { name: 'Phép so sánh 1' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Nối điều kiện' }).textContent).toContain('VÀ')
    expect(screen.getByRole('checkbox', { name: 'BTCUSDT' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('checkbox', { name: 'ETHUSDT' }).getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(RULE_METRICS.find((item) => item.metric === 'volume_z')!.hint)).toBeTruthy()
  })

  test('quy tắc mới được lưu không kèm mã và trả về qua onSaved', async () => {
    const { user, onSaved, initial } = setup()
    await save(user)
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(feed.saveRule.mock.calls[0][0]).toEqual(initial)
    expect(feed.saveRule.mock.calls[0][1]).toBeUndefined()
    expect(onSaved.mock.calls[0][0]).toMatchObject({ rule_id: 'r1', name: 'Lệnh mua lớn' })
  })

  test('sửa quy tắc đã có thì lưu theo mã của nó', async () => {
    const { user } = setup({}, { ...draft, rule_id: 'r9', enabled: true, created_ms: T0 })
    await replace(user, 'Tên quy tắc', 'Tên mới')
    await save(user)
    await waitFor(() => expect(feed.saveRule).toHaveBeenCalledTimes(1))
    expect(feed.saveRule.mock.calls[0][0]).toMatchObject({ name: 'Tên mới' })
    expect(feed.saveRule.mock.calls[0][1]).toBe('r9')
  })

  test('thêm điều kiện, đổi chỉ số, phép so sánh và cách nối', async () => {
    const { user } = setup()
    await user.click(button('Thêm điều kiện'))
    await pick(user, screen.getByRole('combobox', { name: 'Chỉ số 2' }), /^return_pct/)
    await pick(user, screen.getByRole('combobox', { name: 'Phép so sánh 2' }), /^(≤|<=)/)
    await replace(user, 'Ngưỡng 2', '-0,5')
    await pick(user, screen.getByRole('combobox', { name: 'Nối điều kiện' }), 'HOẶC')
    await save(user)
    await waitFor(() => expect(feed.saveRule).toHaveBeenCalledTimes(1))
    expect(feed.saveRule.mock.calls[0][0]).toMatchObject({
      join: 'or',
      conditions: [
        { metric: 'volume_z', op: '>=', value: 3 },
        { metric: 'return_pct', op: '<=', value: -0.5 },
      ],
    })
  })

  test('bỏ một điều kiện thì chỉ còn các điều kiện khác', async () => {
    const { user } = setup({
      conditions: [
        { metric: 'volume_z', op: '>=', value: 3 },
        { metric: 'taker_buy_ratio', op: '>=', value: 0.7 },
      ],
    })
    await user.click(button('Bỏ điều kiện 1'))
    await save(user)
    await waitFor(() => expect(feed.saveRule).toHaveBeenCalledTimes(1))
    expect(feed.saveRule.mock.calls[0][0]).toMatchObject({ conditions: [{ metric: 'taker_buy_ratio', op: '>=', value: 0.7 }] })
  })

  test.each([
    ['0,7', 0.7],
    ['0.7', 0.7],
    ['-0,5', -0.5],
  ])('ngưỡng "%s" được hiểu là %d', async (typed, value) => {
    const { user } = setup()
    await replace(user, 'Ngưỡng 1', typed)
    await save(user)
    await waitFor(() => expect(feed.saveRule).toHaveBeenCalledTimes(1))
    expect(feed.saveRule.mock.calls[0][0]).toMatchObject({ conditions: [{ value }] })
  })

  test.each(['abc', '1.000,5', '500.000'])('ngưỡng "%s" đánh dấu ô và chặn lưu lẫn chạy thử', async (typed) => {
    const { user } = setup()
    await replace(user, 'Ngưỡng 1', typed)
    await save(user)
    await trial(user)
    expect(field('Ngưỡng 1').getAttribute('aria-invalid')).toBe('true')
    expect(feed.saveRule).not.toHaveBeenCalled()
    expect(feed.backtestRule).not.toHaveBeenCalled()
  })

  test.each<[string, Partial<RuleDraft>]>([
    ['tên để trống', { name: '   ' }],
    ['không có điều kiện', { conditions: [] }],
    ['không chọn cặp nào', { scope: { type: 'symbols', symbols: [] } }],
    ['thời gian chờ bằng 0', { cooldown_minutes: 0 }],
  ])('%s thì không lưu', async (_case, patch) => {
    const { user, onSaved } = setup(patch)
    await save(user)
    expect(feed.saveRule).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
  })

  test('chọn thêm cặp và đổi thời gian chờ', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('checkbox', { name: 'SOLUSDT' }))
    await replace(user, 'Thời gian chờ (phút)', '10')
    await save(user)
    await waitFor(() => expect(feed.saveRule).toHaveBeenCalledTimes(1))
    const sent = feed.saveRule.mock.calls[0][0]
    expect(sent.cooldown_minutes).toBe(10)
    expect(sent.scope.type === 'symbols' ? [...sent.scope.symbols].sort() : []).toEqual(['BTCUSDT', 'SOLUSDT'])
  })

  test('áp dụng cho một cụm coin', async () => {
    const { user } = setup()
    const before = new Set(screen.getAllByRole('combobox'))
    await chooseScope(user, 'Cụm coin')
    const clusterSelect = screen.getAllByRole('combobox').find((item) => !before.has(item))!
    await pick(user, clusterSelect, 'Biến động mạnh')
    expect(screen.queryByRole('checkbox', { name: 'BTCUSDT' })).toBeNull()
    await save(user)
    await waitFor(() => expect(feed.saveRule).toHaveBeenCalledTimes(1))
    expect(feed.saveRule.mock.calls[0][0].scope).toEqual({ type: 'cluster', cluster: 'volatile' })
  })

  test('nguồn dữ liệu từ chối thì hiện câu báo lỗi của nó', async () => {
    feed.saveRule.mockRejectedValue(new FeedError('invalid_input', 'Không lưu được quy tắc này.'))
    const { user, onSaved } = setup()
    await save(user)
    expect(await screen.findByText('Không lưu được quy tắc này.')).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
  })
})

describe('RuleEditor: chạy thử 30 ngày (AT-06)', () => {
  beforeEach(() => {
    feed.backtestRule.mockImplementation(async () => result)
  })

  test('gửi form chưa lưu và hiện kết quả sau 15 phút trước tiên', async () => {
    const { user } = setup()
    await replace(user, 'Ngưỡng 1', '4')
    await trial(user)
    await bar(/-0,2% đến 0%: 43 lần/)
    expect(feed.backtestRule.mock.calls[0][0]).toMatchObject({ conditions: [{ metric: 'volume_z', op: '>=', value: 4 }] })
    expect(feed.saveRule).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: '15 phút' }).getAttribute('aria-selected')).toBe('true')
    // Xét từng phần tử: chữ cả trang dính số của hai phần tử cạnh nhau.
    expect(screen.getAllByText(/(?<![\d,.])47(?![\d,.])/).length).toBeGreaterThan(0)
    expect(page()).toMatch(/\+0,31?%/)
    expect(page()).toContain(`${num(61)}%`)
    expect(page()).toContain('chưa tính phí và trượt giá')
    expect(page()).not.toContain('Kết quả của điều kiện trước khi sửa')
  })

  test('đổi mốc 5 và 60 phút thì đổi số liệu và phân phối', async () => {
    const { user } = setup()
    await trial(user)
    await user.click(await screen.findByRole('tab', { name: '5 phút' }))
    expect(titles()).toMatch(/-0,1% đến 0%: 41 lần/)
    expect(page()).toMatch(/-0,12?%/)
    expect(page()).toContain('39%')
    await user.click(screen.getByRole('tab', { name: '60 phút' }))
    expect(titles()).toMatch(/-0,4% đến 0%: 44 lần/)
    expect(page()).toMatch(/\+0,78?%/)
    expect(page()).toContain('72%')
  })

  test('sửa form sau khi chạy thì đánh dấu kết quả đã cũ', async () => {
    const { user } = setup()
    await trial(user)
    await bar(/43 lần/)
    await replace(user, 'Ngưỡng 1', '5')
    expect(screen.getByText(/Kết quả của điều kiện trước khi sửa/)).toBeTruthy()
  })

  test('không có lần báo nào thì nói rõ', async () => {
    feed.backtestRule.mockImplementation(async () => ({
      ...result,
      alerts: 0,
      returns: result.returns.map((item) => ({ ...item, count: 0, mean_pct: null, up_ratio: null, bins: [] })),
    }))
    const { user } = setup()
    await trial(user)
    expect(await screen.findByText(/Không có lần báo nào trong 30 ngày/)).toBeTruthy()
  })

  test('chạy thử lỗi thì có Thử lại', async () => {
    feed.backtestRule.mockRejectedValueOnce(new Error('hỏng'))
    const { user } = setup()
    await trial(user)
    const retry = await screen.findByRole('button', { name: 'Thử lại' })
    await user.click(retry)
    expect(within(document.body).queryByRole('button', { name: 'Thử lại' })).toBeNull()
    await bar(/43 lần/)
  })
})
