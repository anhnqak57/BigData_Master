// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '@/App'
import { FeedError } from '@/lib/types'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))
vi.mock('@/components/chart/KChart', () => ({ KChart: () => null }))

const NOTICE = 'Đăng nhập giả lập: tài khoản chỉ nằm trong trình duyệt này. Đừng dùng mật khẩu thật.'

function open(url: string) {
  window.history.pushState(null, '', url)
  render(<App />)
  return userEvent.setup()
}

const main = () => screen.getByRole('main')
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const button = (name: string) => within(main()).getByRole<HTMLButtonElement>('button', { name })
const linkTo = (href: string) => {
  const link = within(main())
    .getAllByRole('link')
    .find((item) => item.getAttribute('href') === href)
  if (!link) throw new Error(`Không có liên kết tới ${href}`)
  return link
}

function signInWorks() {
  const start = async (username: string) => {
    setSnapshot({ session: { username } })
    return { username }
  }
  feed.signIn.mockImplementation(start)
  feed.signUp.mockImplementation(start)
}

beforeEach(() => {
  resetFeed()
  signInWorks()
})

describe('đăng nhập', () => {
  it('có đủ ô, gợi ý tự điền và lời nhắc giả lập', () => {
    open('/login')
    expect(field('Tên đăng nhập').getAttribute('autocomplete')).toBe('username')
    expect(field('Mật khẩu').getAttribute('autocomplete')).toBe('current-password')
    expect(field('Mật khẩu').type).toBe('password')
    expect(button('Đăng nhập')).toBeTruthy()
    expect(main().textContent).toContain(NOTICE)
  })

  it('AT-11: khách vào /rules, đăng nhập xong thì về lại /rules', async () => {
    const user = open('/rules')
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    await user.type(field('Tên đăng nhập'), 'manh')
    await user.type(field('Mật khẩu'), 'matkhau123')
    await user.click(button('Đăng nhập'))
    await waitFor(() => expect(window.location.pathname).toBe('/rules'))
    expect(feed.signIn).toHaveBeenCalledWith('manh', 'matkhau123')
  })

  it('không có nơi định tới thì về trang đầu', async () => {
    const user = open('/login')
    await user.type(field('Tên đăng nhập'), 'manh')
    await user.type(field('Mật khẩu'), 'matkhau123')
    await user.click(button('Đăng nhập'))
    await waitFor(() => expect(window.location.pathname).toBe('/'))
  })

  it('hiện câu lỗi của nguồn dữ liệu và giữ tên đăng nhập', async () => {
    feed.signIn.mockRejectedValue(new FeedError('invalid_credentials', 'Sai tên đăng nhập hoặc mật khẩu.'))
    const user = open('/login')
    await user.type(field('Tên đăng nhập'), 'manh')
    await user.type(field('Mật khẩu'), 'saimatkhau')
    await user.click(button('Đăng nhập'))
    expect((await screen.findByRole('alert')).textContent).toContain('Sai tên đăng nhập hoặc mật khẩu.')
    expect(field('Tên đăng nhập').value).toBe('manh')
    expect(window.location.pathname).toBe('/login')
  })

  it('khóa nút trong lúc đang gửi', async () => {
    feed.signIn.mockImplementation(() => new Promise(() => {}))
    const user = open('/login')
    await user.type(field('Tên đăng nhập'), 'manh')
    await user.type(field('Mật khẩu'), 'matkhau123')
    const submit = button('Đăng nhập')
    await user.click(submit)
    await waitFor(() => expect(submit.disabled).toBe(true))
  })

  it('đã đăng nhập mà mở /login thì về trang đầu', async () => {
    setSnapshot({ session: { username: 'manh' } })
    open('/login')
    await waitFor(() => expect(window.location.pathname).toBe('/'))
  })
})

describe('đăng ký', () => {
  async function fill(user: ReturnType<typeof userEvent.setup>, again: string) {
    await user.type(field('Tên đăng nhập'), 'manh')
    await user.type(field('Mật khẩu'), 'matkhau123')
    await user.type(field('Nhập lại mật khẩu'), again)
    await user.click(button('Tạo tài khoản'))
  }

  it('có đủ ô, gợi ý tự điền và lời nhắc giả lập', () => {
    open('/register')
    expect(field('Tên đăng nhập').getAttribute('autocomplete')).toBe('username')
    expect(field('Mật khẩu').getAttribute('autocomplete')).toBe('new-password')
    expect(field('Nhập lại mật khẩu').getAttribute('autocomplete')).toBe('new-password')
    expect(main().textContent).toContain(NOTICE)
  })

  it('mật khẩu nhập lại khác thì không gọi nguồn dữ liệu', async () => {
    const user = open('/register')
    await fill(user, 'matkhau124')
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(feed.signUp).not.toHaveBeenCalled()
  })

  it('tên đã có người dùng thì hiện câu lỗi', async () => {
    feed.signUp.mockRejectedValue(new FeedError('username_taken', 'Tên đăng nhập đã có người dùng.'))
    const user = open('/register')
    await fill(user, 'matkhau123')
    expect((await screen.findByRole('alert')).textContent).toContain('Tên đăng nhập đã có người dùng.')
    expect(field('Tên đăng nhập').value).toBe('manh')
  })

  it('từ /rules qua màn đăng nhập sang đăng ký, tạo xong vẫn về /rules', async () => {
    const user = open('/rules')
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    await user.click(linkTo('/register'))
    await fill(user, 'matkhau123')
    await waitFor(() => expect(window.location.pathname).toBe('/rules'))
    expect(feed.signUp).toHaveBeenCalledWith('manh', 'matkhau123')
  })

  it('liên kết từ đăng ký về đăng nhập cũng giữ nơi định tới', async () => {
    const user = open('/account')
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    await user.click(linkTo('/register'))
    await user.click(linkTo('/login'))
    await user.type(field('Tên đăng nhập'), 'manh')
    await user.type(field('Mật khẩu'), 'matkhau123')
    await user.click(button('Đăng nhập'))
    await waitFor(() => expect(window.location.pathname).toBe('/account'))
  })
})
