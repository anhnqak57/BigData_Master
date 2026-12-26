// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { DistributionChart, type DistributionSeries } from './DistributionChart'

// Chỉ dùng mốc âm và 0: đặc tả không nói mốc dương có dấu "+" hay không.
const bins = (first: number, second: number) => [
  { from_pct: -0.4, to_pct: -0.2, count: first },
  { from_pct: -0.2, to_pct: 0, count: second },
]
const buy: DistributionSeries = { label: 'Mua', tone: 'up', bins: bins(0, 12) }
const sell: DistributionSeries = { label: 'Bán', tone: 'down', bins: bins(3, 4) }

/** Chữ của title, dù là thuộc tính HTML hay phần tử <title> trong SVG (getByTitle bỏ sót loại lồng trong hình). */
const titles = () =>
  [...document.querySelectorAll('[title], svg title')].map((node) => node.getAttribute('title') ?? node.textContent ?? '')

describe('DistributionChart', () => {
  test('là một hình được đặt tên theo label', () => {
    render(<DistributionChart label="Biến động sau 15 phút" series={[buy]} />)
    expect(screen.getByRole('img', { name: 'Biến động sau 15 phút' })).toBeTruthy()
  })

  test('một chuỗi: mỗi khoảng một phần tử có title, không có chú giải', () => {
    render(<DistributionChart label="Phân phối" series={[buy]} />)
    expect(titles()).toContain('-0,4% đến -0,2%: 0 lần')
    expect(titles()).toContain('-0,2% đến 0%: 12 lần')
    expect(titles().filter((title) => title.endsWith(' lần'))).toHaveLength(2)
    expect(screen.queryByText('Mua')).toBeNull()
  })

  test('nhiều chuỗi: title kèm tên chuỗi và có chú giải', () => {
    render(<DistributionChart label="Phân phối" series={[buy, sell]} />)
    expect(titles()).toContain('Mua · -0,2% đến 0%: 12 lần')
    expect(titles()).toContain('Bán · -0,4% đến -0,2%: 3 lần')
    expect(titles().filter((title) => title.endsWith(' lần'))).toHaveLength(4)
    expect(screen.getByText('Mua')).toBeTruthy()
    expect(screen.getByText('Bán')).toBeTruthy()
  })

  test('mọi số đếm bằng 0 thì nói chưa có lần nào', () => {
    render(<DistributionChart label="Phân phối" series={[{ label: 'Mua', tone: 'up', bins: bins(0, 0) }]} />)
    expect(screen.getByText('Chưa có lần nào.')).toBeTruthy()
  })
})
