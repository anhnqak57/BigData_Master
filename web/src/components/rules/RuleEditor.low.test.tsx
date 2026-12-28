// @vitest-environment jsdom
// QA2-6: ngưỡng rất nhỏ mở lại không được thành dạng số mũ "9e-7" mà form không đọc được.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuleCondition, UserRule } from '@/lib/types'
import { T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { RuleEditor } from './RuleEditor'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const stored = (conditions: RuleCondition[]): UserRule => ({
  rule_id: 'r1',
  name: 'Giá dự báo thấp',
  join: 'and',
  conditions,
  scope: { type: 'symbols', symbols: ['BTCUSDT'] },
  cooldown_minutes: 5,
  enabled: false,
  created_ms: T0,
})

const field = (n: number) => screen.getByRole<HTMLInputElement>('textbox', { name: `Ngưỡng ${n}` })
const save = () => userEvent.setup().click(screen.getByRole('button', { name: 'Lưu quy tắc' }))

beforeEach(() => {
  resetFeed()
})

describe('sửa quy tắc đã lưu', () => {
  it.each<[number, string]>([
    [0.0000009, '0,0000009'],
    [0.0000001251, '0,0000001251'],
  ])('ngưỡng %s hiện là %s và lưu lại được nguyên giá trị', async (value, shown) => {
    const rule = stored([{ metric: 'price_forecast_15m', op: '<=', value }])
    render(<RuleEditor rule={rule} initial={rule} onSaved={() => {}} />)
    expect(field(1).value).toBe(shown)
    await save()
    await waitFor(() => expect(feed.saveRule).toHaveBeenCalled())
    expect(feed.saveRule.mock.lastCall?.[0].conditions).toEqual(rule.conditions)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('ngưỡng thường vẫn hiện dạng gọn, không dấu ngăn nghìn, và lưu lại được', async () => {
    const rule = stored([
      { metric: 'taker_buy_ratio', op: '>=', value: 0.7 },
      { metric: 'return_pct', op: '<=', value: -0.5 },
      { metric: 'quote_volume', op: '>=', value: 500000 },
    ])
    render(<RuleEditor rule={rule} initial={rule} onSaved={() => {}} />)
    expect([1, 2, 3].map((n) => field(n).value)).toEqual(['0,7', '-0,5', '500000'])
    await save()
    await waitFor(() => expect(feed.saveRule).toHaveBeenCalled())
    expect(feed.saveRule.mock.lastCall?.[0].conditions).toEqual(rule.conditions)
  })
})
