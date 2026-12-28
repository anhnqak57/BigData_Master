// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { signedPct } from '@/lib/format'
import type { Horizon, ReturnDistribution, ReturnGroup } from '@/lib/types'
import { ReturnCard } from './ReturnCard'

// Số đếm = mốc * 1000 + nhóm, nên nhìn số là biết đang hiện nhóm nào ở mốc nào.
const horizons = (group: number, mean: number): ReturnDistribution[] =>
  ([5, 15, 60] as Horizon[]).map((horizon) => {
    const count = horizon * 10 + group
    return { horizon, count, mean_pct: mean, up_ratio: 0.5, bins: [{ from_pct: -0.2, to_pct: 0, count }] }
  })

const groups: ReturnGroup[] = [
  { by: 'direction', value: 'buy', horizons: horizons(1, 0.4) },
  { by: 'direction', value: 'sell', horizons: horizons(2, -0.3) },
  { by: 'direction', value: 'mixed', horizons: horizons(3, 0.2) },
  { by: 'kind', value: 'large_orders', horizons: horizons(4, 0.6) },
  { by: 'kind', value: 'crowd', horizons: horizons(5, -0.7) },
]

type User = ReturnType<typeof userEvent.setup>

/** Đặc tả không nói "Tách theo" là danh sách chọn, nút chọn một hay thẻ, nên chấp nhận cả ba. */
async function splitBy(user: User, name: 'Hướng' | 'Kiểu') {
  const select = screen.queryByRole('combobox', { name: 'Tách theo' })
  if (select) {
    await user.click(select)
    await user.click(await screen.findByRole('option', { name }))
  } else {
    await user.click(screen.queryByRole('radio', { name }) ?? screen.getByRole('tab', { name }))
  }
}

const page = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
/** Xét từng phần tử: chữ cả trang dính số của hai phần tử cạnh nhau. */
const shows = (count: number) => {
  const pattern = new RegExp(`(?<![\\d,.])${count}(?![\\d,.])`)
  return [...document.body.querySelectorAll('*')].some((element) => pattern.test(element.textContent ?? ''))
}
/** Trung bình ghi 1 hoặc 2 chữ số thập phân đều được. */
const showsMean = (value: number) => page().includes(signedPct(value, 1)) || page().includes(signedPct(value, 2))

describe('ReturnCard', () => {
  test('mặc định mốc 15 phút và ghi rõ chưa tính phí', () => {
    render(<ReturnCard groups={groups} />)
    expect(screen.getByRole('tab', { name: '15 phút' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: '5 phút' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: '60 phút' })).toBeTruthy()
    expect(page()).toContain('chưa tính phí và trượt giá')
  })

  test('tách theo hướng: ba nhóm, mỗi nhóm có số lần và trung bình', async () => {
    const user = userEvent.setup()
    render(<ReturnCard groups={groups} />)
    await splitBy(user, 'Hướng')
    for (const name of ['Mua', 'Bán', 'Hai chiều']) expect(page()).toContain(name)
    for (const count of [151, 152, 153]) expect(shows(count)).toBe(true)
    for (const mean of [0.4, -0.3, 0.2]) expect(showsMean(mean)).toBe(true)
    expect(shows(154)).toBe(false)
  })

  test('tách theo kiểu thay bằng hai nhóm kiểu', async () => {
    const user = userEvent.setup()
    render(<ReturnCard groups={groups} />)
    await splitBy(user, 'Kiểu')
    for (const name of ['Lệnh lớn', 'Đám đông']) expect(page()).toContain(name)
    for (const count of [154, 155]) expect(shows(count)).toBe(true)
    for (const mean of [0.6, -0.7]) expect(showsMean(mean)).toBe(true)
    expect(shows(151)).toBe(false)
  })

  test('đổi mốc thời gian thì đổi số liệu', async () => {
    const user = userEvent.setup()
    render(<ReturnCard groups={groups} />)
    await splitBy(user, 'Hướng')
    await user.click(screen.getByRole('tab', { name: '5 phút' }))
    expect(shows(51)).toBe(true)
    expect(shows(151)).toBe(false)
    await user.click(screen.getByRole('tab', { name: '60 phút' }))
    expect(shows(601)).toBe(true)
    expect(shows(51)).toBe(false)
  })

  test('nhóm chưa có lần nào không hiện NaN hay null', () => {
    const empty = groups.map((group) => ({
      ...group,
      horizons: group.horizons.map((item) => ({ ...item, count: 0, mean_pct: null, up_ratio: null, bins: [] })),
    }))
    render(<ReturnCard groups={empty} />)
    expect(page()).not.toMatch(/NaN|null|undefined/)
  })
})
