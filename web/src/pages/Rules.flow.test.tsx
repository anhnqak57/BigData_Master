// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RULE_TEMPLATES } from '@/lib/rules'
import type { UserRule } from '@/lib/types'
import { Rules } from '@/pages/Rules'
import { T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

let stored: UserRule[] = []

beforeEach(() => {
  resetFeed()
  stored = []
  setSnapshot({ session: { username: 'manh' } })
  feed.getRules.mockImplementation(async () => [...stored])
  feed.saveRule.mockImplementation(async (draft, ruleId = 'r1') => {
    const saved = { ...draft, rule_id: ruleId, enabled: false, created_ms: T0 }
    stored = [...stored.filter((item) => item.rule_id !== ruleId), saved]
    return saved
  })
  feed.setRuleEnabled.mockImplementation(async (id, enabled) => {
    const next = { ...stored.find((item) => item.rule_id === id)!, enabled }
    stored = stored.map((item) => (item.rule_id === id ? next : item))
    return next
  })
})

describe('từ mẫu tới quy tắc đang bật', () => {
  it('chọn mẫu, lưu rồi bật', async () => {
    const template = RULE_TEMPLATES.find((item) => item.id === 'large_buy')!
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <Rules />
      </MemoryRouter>,
    )
    await user.click(await screen.findByRole('button', { name: 'Tạo quy tắc' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tạo quy tắc từ mẫu' })
    const title = within(dialog).getByText(template.name)
    await user.click(title)
    let node: HTMLElement = title
    while (!within(node).queryByRole('button', { name: 'Dùng mẫu này' })) node = node.parentElement!
    await user.click(within(node).getAllByRole('button', { name: 'Dùng mẫu này' })[0])

    const name = await screen.findByRole('textbox', { name: 'Tên quy tắc' })
    expect(feed.saveRule).not.toHaveBeenCalled()
    await user.clear(name)
    await user.type(name, 'Mua lớn của tôi')
    await user.click(screen.getByRole('button', { name: 'Lưu quy tắc' }))

    await waitFor(() => expect(feed.saveRule).toHaveBeenCalledTimes(1))
    const [draft, ruleId] = feed.saveRule.mock.calls[0]
    expect(ruleId).toBeUndefined()
    expect(draft).toMatchObject({
      name: 'Mua lớn của tôi',
      join: 'and',
      conditions: template.conditions,
      scope: { type: 'symbols', symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] },
      cooldown_minutes: 5,
    })

    const toggle = await screen.findByRole('switch', { name: 'Bật quy tắc Mua lớn của tôi' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await user.click(toggle)
    expect(feed.setRuleEnabled).toHaveBeenCalledWith('r1', true)
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
  })
})
