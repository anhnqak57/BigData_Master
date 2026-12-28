// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import { day } from '@/lib/format'
import { FeedError } from '@/lib/types'
import { T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))
vi.mock('@/components/chart/KChart', () => ({ KChart: () => null }))

const main = () => screen.getByRole('main')
const text = () => main().textContent ?? ''
// Nhãn của ba ô mật khẩu không được chốt, gợi ý tự điền thì có.
const inputs = (autocomplete: string) => [...main().querySelectorAll<HTMLInputElement>(`input[autocomplete="${autocomplete}"]`)]

function open() {
  window.history.pushState(null, '', '/account')
  render(<App />)
  return userEvent.setup()
}

async function changePassword(user: ReturnType<typeof userEvent.setup>, current: string, next: string, again: string) {
  await waitFor(() => expect(inputs('new-password')).toHaveLength(2))
  const [currentInput] = inputs('current-password')
  const [nextInput, againInput] = inputs('new-password')
  await user.type(currentInput, current)
  await user.type(nextInput, next)
  await user.type(againInput, `${again}{Enter}`)
  return [currentInput, nextInput, againInput]
}

beforeEach(() => {
  resetFeed()
  setSnapshot({ session: { username: 'manh' } })
  feed.getAccount.mockResolvedValue({
    username: 'manh',
    created_ms: T0,
    rules_total: 4,
    rules_enabled: 3,
    drawings_total: 9,
  })
})

describe('tài khoản', () => {
  it('hiện tên, ngày tạo, số quy tắc và số bản vẽ', async () => {
    open()
    await waitFor(() => expect(text()).toContain('4 (3 đang bật)'))
    expect(text()).toContain('manh')
    expect(text()).toContain(day(T0))
    expect(text()).toContain('Quy tắc')
    expect(text()).toMatch(/Bản vẽ\D{0,20}9/)
  })

  it('đổi mật khẩu thành công thì xóa trắng các ô', async () => {
    const user = open()
    const fields = await changePassword(user, 'matkhaucu1', 'matkhaumoi1', 'matkhaumoi1')
    await waitFor(() => expect(feed.changePassword).toHaveBeenCalledWith('matkhaucu1', 'matkhaumoi1'))
    await waitFor(() => expect(fields.map((input) => input.value)).toEqual(['', '', '']))
  })

  it('mật khẩu mới nhập lại khác thì không gọi nguồn dữ liệu', async () => {
    const user = open()
    await changePassword(user, 'matkhaucu1', 'matkhaumoi1', 'matkhaumoi2')
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(feed.changePassword).not.toHaveBeenCalled()
  })

  it('sai mật khẩu hiện tại thì hiện câu lỗi', async () => {
    feed.changePassword.mockRejectedValue(new FeedError('invalid_credentials', 'Mật khẩu hiện tại không đúng.'))
    const user = open()
    await changePassword(user, 'saimatkhau', 'matkhaumoi1', 'matkhaumoi1')
    expect((await screen.findByRole('alert')).textContent).toContain('Mật khẩu hiện tại không đúng.')
  })

  it('"Đăng xuất" kết thúc phiên', async () => {
    feed.signOut.mockImplementation(async () => setSnapshot({ session: null }))
    const user = open()
    await user.click(await within(main()).findByRole('button', { name: 'Đăng xuất' }))
    expect(feed.signOut).toHaveBeenCalled()
    await waitFor(() => expect(window.location.pathname).not.toBe('/account'))
  })

  it('không tải được thì có "Thử lại"', async () => {
    feed.getAccount.mockRejectedValueOnce(new Error('hỏng'))
    const user = open()
    await user.click(await within(main()).findByRole('button', { name: 'Thử lại' }))
    await waitFor(() => expect(text()).toContain('4 (3 đang bật)'))
  })
})
