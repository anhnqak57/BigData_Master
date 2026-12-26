// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuleEditorProps } from '@/components/rules/RuleEditor'
import { describeScope, RULE_TEMPLATES } from '@/lib/rules'
import { FeedError, type UserRule } from '@/lib/types'
import { Rules } from '@/pages/Rules'
import { T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const editor = vi.hoisted(() => ({ props: null as unknown }))
vi.mock('@/components/rules/RuleEditor', () => ({
  RuleEditor: (props: RuleEditorProps) => {
    editor.props = props
    // Tên lúc dựng: không đổi theo props, nên lộ ra nếu trang không dựng lại form.
    const [mounted] = useState(props.initial.name)
    return <div data-testid="editor" data-mounted={mounted} />
  },
}))

const props = () => editor.props as RuleEditorProps
const mountedName = () => screen.getByTestId('editor').getAttribute('data-mounted')

const rule = (patch: Partial<UserRule>): UserRule => ({
  rule_id: 'r1',
  name: 'Mua lớn',
  join: 'and',
  conditions: [
    { metric: 'volume_z', op: '>=', value: 3 },
    { metric: 'taker_buy_ratio', op: '>=', value: 0.7 },
  ],
  scope: { type: 'symbols', symbols: ['BTCUSDT'] },
  cooldown_minutes: 7,
  enabled: false,
  created_ms: T0,
  ...patch,
})
const FIRST = rule({})
const SECOND = rule({
  rule_id: 'r2',
  name: 'Bán tháo',
  conditions: [{ metric: 'return_pct', op: '<=', value: -0.5 }],
  scope: { type: 'cluster', cluster: 'volatile' },
  cooldown_minutes: 11,
  enabled: true,
})

let stored: UserRule[] = []

// Hộp thoại xác nhận có thể là dialog hoặc alertdialog.
const confirmDialog = () => waitFor(() => screen.queryByRole('alertdialog') ?? screen.getByRole('dialog'))
const text = () => document.body.textContent ?? ''
const toggle = (name: string) => screen.getByRole('switch', { name: `Bật quy tắc ${name}` })
const checked = (name: string) => toggle(name).getAttribute('aria-checked')

async function open() {
  render(
    <MemoryRouter>
      <Rules />
    </MemoryRouter>,
  )
  if (stored.length) await screen.findByRole('switch', { name: `Bật quy tắc ${stored[0].name}` })
  return userEvent.setup()
}

async function useTemplate(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: 'Tạo quy tắc' }))
  const dialog = await screen.findByRole('dialog', { name: 'Tạo quy tắc từ mẫu' })
  const title = within(dialog).getByText(name)
  await user.click(title)
  // Một nút chung cho mẫu đang chọn, hoặc mỗi mẫu một nút: lấy nút cùng khối nhỏ nhất với tên mẫu.
  let node: HTMLElement = title
  while (!within(node).queryByRole('button', { name: 'Dùng mẫu này' })) node = node.parentElement!
  await user.click(within(node).getAllByRole('button', { name: 'Dùng mẫu này' })[0])
}

beforeEach(() => {
  resetFeed()
  editor.props = null
  stored = [FIRST, SECOND]
  setSnapshot({ session: { username: 'manh' } })
  feed.getRules.mockImplementation(async () => [...stored])
  feed.setRuleEnabled.mockImplementation(async (id, enabled) => {
    const next = { ...stored.find((item) => item.rule_id === id)!, enabled }
    stored = stored.map((item) => (item.rule_id === id ? next : item))
    return next
  })
  feed.deleteRule.mockImplementation(async (id) => {
    stored = stored.filter((item) => item.rule_id !== id)
  })
})

describe('danh sách quy tắc', () => {
  it('mỗi quy tắc có tên, điều kiện, phạm vi, thời gian chờ và công tắc', async () => {
    await open()
    expect(text()).toContain('Mua lớn')
    expect(text()).toContain('volume_z ≥ 3 VÀ taker_buy_ratio ≥ 0,7')
    expect(text()).toContain(describeScope(FIRST.scope, 3))
    expect(text()).toContain(describeScope(SECOND.scope, 3))
    expect(text()).toMatch(/7 phút/)
    expect(text()).toMatch(/11 phút/)
    expect(checked('Mua lớn')).toBe('false')
    expect(checked('Bán tháo')).toBe('true')
  })

  it('bật và tắt qua công tắc', async () => {
    const user = await open()
    await user.click(toggle('Mua lớn'))
    expect(feed.setRuleEnabled).toHaveBeenLastCalledWith('r1', true)
    await waitFor(() => expect(checked('Mua lớn')).toBe('true'))
    await user.click(toggle('Bán tháo'))
    expect(feed.setRuleEnabled).toHaveBeenLastCalledWith('r2', false)
    await waitFor(() => expect(checked('Bán tháo')).toBe('false'))
  })

  it('vượt giới hạn thì công tắc vẫn tắt và hiện lời của nguồn dữ liệu', async () => {
    feed.setRuleEnabled.mockRejectedValue(new FeedError('rule_limit', 'Chỉ bật được tối đa 10 quy tắc.'))
    const user = await open()
    await user.click(toggle('Mua lớn'))
    await waitFor(() => expect(text()).toContain('Chỉ bật được tối đa 10 quy tắc.'))
    expect(checked('Mua lớn')).toBe('false')
  })

  it('xóa phải hỏi trước; đóng hộp thoại thì không xóa', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'Xóa quy tắc Mua lớn' }))
    await confirmDialog()
    expect(feed.deleteRule).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(feed.deleteRule).not.toHaveBeenCalled()
    expect(toggle('Mua lớn')).toBeTruthy()
  })

  it('xác nhận thì xóa và bỏ khỏi danh sách', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'Xóa quy tắc Mua lớn' }))
    const dialog = await confirmDialog()
    await user.click(within(dialog).getByRole('button', { name: /^Xóa/ }))
    expect(feed.deleteRule).toHaveBeenCalledWith('r1')
    await waitFor(() => expect(screen.queryByRole('switch', { name: 'Bật quy tắc Mua lớn' })).toBeNull())
  })

  it('chọn quy tắc nào thì mở form của quy tắc đó, dựng lại từ đầu', async () => {
    const user = await open()
    await user.click(screen.getByText('Mua lớn'))
    expect(props().rule).toEqual(FIRST)
    expect(props().initial).toMatchObject({ name: 'Mua lớn', conditions: FIRST.conditions, cooldown_minutes: 7 })
    expect(mountedName()).toBe('Mua lớn')
    await user.click(screen.getByText('Bán tháo'))
    expect(props().rule).toEqual(SECOND)
    expect(mountedName()).toBe('Bán tháo')
  })

  it('lưu xong thì tải lại danh sách và chọn quy tắc vừa lưu', async () => {
    const user = await open()
    await useTemplate(user, 'Chỉ lệnh mua lớn')
    const saved = rule({ rule_id: 'r9', name: 'Vừa lưu' })
    stored = [...stored, saved]
    await act(async () => props().onSaved(saved))
    expect(await screen.findByRole('switch', { name: 'Bật quy tắc Vừa lưu' })).toBeTruthy()
    await waitFor(() => expect(props().rule?.rule_id).toBe('r9'))
    expect(mountedName()).toBe('Vừa lưu')
  })

  it('chưa có quy tắc nào', async () => {
    stored = []
    await open()
    expect(await screen.findByText(/Chưa có quy tắc nào/)).toBeTruthy()
  })

  it('không tải được thì "Thử lại" tải lại', async () => {
    feed.getRules.mockRejectedValueOnce(new Error('hỏng'))
    stored = [FIRST]
    render(
      <MemoryRouter>
        <Rules />
      </MemoryRouter>,
    )
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByRole('switch', { name: 'Bật quy tắc Mua lớn' })).toBeTruthy()
  })
})

describe('tạo quy tắc từ mẫu', () => {
  it('hộp thoại có ba mẫu và "Bắt đầu từ trống"', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: 'Tạo quy tắc' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tạo quy tắc từ mẫu' })
    expect(RULE_TEMPLATES).toHaveLength(3)
    for (const template of RULE_TEMPLATES) expect(within(dialog).getByText(template.name)).toBeTruthy()
    expect(within(dialog).getByText('Bắt đầu từ trống')).toBeTruthy()
  })

  it.each(['default', 'large_buy', 'crowd_sell'])('mẫu %s mở form với bản nháp điền sẵn, chưa lưu gì', async (id) => {
    const template = RULE_TEMPLATES.find((item) => item.id === id)!
    const user = await open()
    await useTemplate(user, template.name)
    expect(props().rule).toBeNull()
    expect(props().initial).toMatchObject({
      join: 'and',
      conditions: template.conditions,
      scope: { type: 'symbols', symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] },
      cooldown_minutes: 5,
    })
    expect(feed.saveRule).not.toHaveBeenCalled()
  })

  it('"Bắt đầu từ trống" mở form cho quy tắc mới', async () => {
    const user = await open()
    await user.click(screen.getByText('Mua lớn'))
    await useTemplate(user, 'Bắt đầu từ trống')
    await waitFor(() => expect(props().rule).toBeNull())
    expect(feed.saveRule).not.toHaveBeenCalled()
  })
})
