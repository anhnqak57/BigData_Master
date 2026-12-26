// @vitest-environment jsdom
// QA2-10: bật quy tắc xong mà tải lại danh sách hỏng thì công tắc không được lặng lẽ đứng ở "tắt".
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserRule } from '@/lib/types'
import { Rules } from '@/pages/Rules'
import { T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

let stored: UserRule

const toggle = () => screen.queryByRole('switch', { name: 'Bật quy tắc Mua lớn' })
const checked = () => toggle()?.getAttribute('aria-checked')
const retry = () => screen.queryByRole('button', { name: 'Thử lại' })

async function open() {
  render(
    <MemoryRouter>
      <Rules />
    </MemoryRouter>,
  )
  await screen.findByRole('switch', { name: 'Bật quy tắc Mua lớn' })
  return userEvent.setup()
}

beforeEach(() => {
  resetFeed()
  stored = {
    rule_id: 'r1',
    name: 'Mua lớn',
    join: 'and',
    conditions: [{ metric: 'volume_z', op: '>=', value: 3 }],
    scope: { type: 'symbols', symbols: ['BTCUSDT'] },
    cooldown_minutes: 5,
    enabled: false,
    created_ms: T0,
  }
  setSnapshot({ session: { username: 'manh' } })
  feed.getRules.mockImplementation(async () => [stored])
  feed.setRuleEnabled.mockImplementation(async (_id, enabled) => {
    stored = { ...stored, enabled }
    return stored
  })
})

describe('bật, tắt quy tắc', () => {
  it('bật xong mà tải lại danh sách hỏng: hiện "Thử lại" hoặc công tắc theo trạng thái đã lưu', async () => {
    const user = await open()
    feed.getRules.mockRejectedValueOnce(new Error('hỏng'))
    await user.click(toggle()!)
    await waitFor(() =>
      expect(retry() !== null || checked() === 'true', 'công tắc vẫn tắt và không báo lỗi').toBe(true),
    )
    const button = retry()
    if (button) await user.click(button)
    await waitFor(() => expect(checked()).toBe('true'))
  })

  it('bình thường: bật rồi tắt được, không hiện lỗi', async () => {
    const user = await open()
    await user.click(toggle()!)
    await waitFor(() => expect(checked()).toBe('true'))
    await user.click(toggle()!)
    await waitFor(() => expect(checked()).toBe('false'))
    expect(retry()).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
