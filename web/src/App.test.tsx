// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))
vi.mock('@/components/chart/KChart', () => ({ KChart: () => null }))

const NAV = [
  ['Giám sát', '/'],
  ['Biểu đồ', '/chart'],
  ['Quy tắc', '/rules'],
  ['Lịch sử', '/history'],
  ['Mô hình', '/models'],
]

function open(url: string, username?: string) {
  window.history.pushState(null, '', url)
  if (username) setSnapshot({ session: { username } })
  render(<App />)
}

// Đầu mỗi thẻ cũng là <header>; thanh trên đứng đầu tài liệu.
const banner = () => within(screen.getAllByRole('banner')[0])
const navLinks = () =>
  within(banner().getByRole('navigation'))
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')])

beforeEach(resetFeed)

describe('đường dẫn và thanh điều hướng', () => {
  it.each(['/', '/chart', '/history', '/models', '/login', '/register'])('khách mở %s: đủ năm mục và nhãn giả lập', (path) => {
    open(path)
    expect(navLinks()).toEqual(NAV)
    expect(banner().getByText('Dữ liệu giả lập')).toBeTruthy()
    expect(screen.queryByText('Không có trang này.')).toBeNull()
    expect(window.location.pathname).toBe(path)
  })

  it.each(['/rules', '/account'])('đã đăng nhập mở %s: ở lại trang, có nhãn giả lập và tên tài khoản', (path) => {
    open(path, 'manh')
    expect(window.location.pathname).toBe(path)
    expect(navLinks()).toEqual(NAV)
    expect(banner().getByText('Dữ liệu giả lập')).toBeTruthy()
    expect(banner().getByRole('link', { name: 'manh' }).getAttribute('href')).toBe('/account')
    expect(banner().queryByRole('link', { name: 'Đăng nhập' })).toBeNull()
    expect(screen.queryByText('Không có trang này.')).toBeNull()
  })

  it('khách thấy liên kết "Đăng nhập" bên phải', () => {
    open('/')
    expect(banner().getByRole('link', { name: 'Đăng nhập' }).getAttribute('href')).toBe('/login')
  })

  it.each(['/rules?tab=mine', '/account'])('khách mở %s bị chuyển sang đăng nhập và nhớ nơi định tới', async (url) => {
    window.history.pushState(null, '', url)
    const entries = window.history.length
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/login'))
    // react-router giữ state của lượt chuyển trang trong history.state.usr.
    expect(window.history.state.usr.from).toBe(url)
    expect(window.history.length).toBe(entries)
  })
})
