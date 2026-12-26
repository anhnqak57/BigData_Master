// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultIndicatorConfig, INDICATORS } from '@/components/chart/indicators'
import type { KChartProps } from '@/components/chart/KChart'
import type { ChartSettings, Drawing, DrawingTool } from '@/lib/types'
import { ChartPage } from '@/pages/Chart'
import { T0 } from '@/test/bars'
import { feed, resetFeed, setSnapshot } from '@/test/fakeFeed'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const chart = vi.hoisted(() => ({ props: null as unknown }))
vi.mock('@/components/chart/KChart', () => ({
  KChart: (props: KChartProps) => {
    chart.props = props
    return null
  },
}))

// Khai riêng các prop T16 thêm, để tệp dùng được cả trước và sau khi KChartProps có chúng.
interface DrawingProps {
  drawings: Drawing[]
  tool: DrawingTool | null
  onDrawingsChange: (drawings: Drawing[]) => void
  onToolDone: () => void
}
const props = () => chart.props as Omit<KChartProps, keyof DrawingProps> & DrawingProps

const line = (id: string, value: number): Drawing => ({
  id,
  tool: 'segment',
  points: [
    { timestamp: T0, value },
    { timestamp: T0 + 60_000, value: value + 1 },
  ],
})
const saved: ChartSettings = { drawings: [line('a', 100)], indicators: null }

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const pressed = (name: string) => button(name).getAttribute('aria-pressed')
const draw = (drawings: Drawing[]) => act(async () => props().onDrawingsChange(drawings))
const ready = () => waitFor(() => expect(button('Đường ngang').disabled).toBe(false))

// Hộp thoại xác nhận có thể là dialog hoặc alertdialog.
const confirmDialog = () => waitFor(() => screen.queryByRole('alertdialog') ?? screen.getByRole('dialog'))

function open(symbol = 'BTCUSDT') {
  const view = render(
    <MemoryRouter initialEntries={[`/chart/${symbol}`]}>
      <Routes>
        <Route path="chart/:symbol?" element={<ChartPage />} />
      </Routes>
    </MemoryRouter>,
  )
  return { ...view, user: userEvent.setup() }
}

beforeEach(() => {
  resetFeed()
  chart.props = null
})

describe('đã đăng nhập', () => {
  beforeEach(() => {
    setSnapshot({ session: { username: 'manh' } })
    feed.getChartSettings.mockResolvedValue(saved)
  })

  it('AT-12: bản vẽ đã lưu của cặp được đưa vào biểu đồ', async () => {
    open('ETHUSDT')
    await waitFor(() => expect(props().drawings).toEqual(saved.drawings))
    expect(feed.getChartSettings).toHaveBeenCalledWith('ETHUSDT')
  })

  it('chỉ báo đã lưu cũng được đưa vào biểu đồ', async () => {
    const indicators = defaultIndicatorConfig()
    const name = INDICATORS[0].name
    indicators[name] = { ...indicators[name], on: !indicators[name].on }
    feed.getChartSettings.mockResolvedValue({ drawings: [], indicators })
    open()
    await waitFor(() => expect(props().indicators).toEqual(indicators))
    await ready()
    await draw([line('b', 200)])
    expect(feed.saveChartSettings).toHaveBeenLastCalledWith('BTCUSDT', { drawings: [line('b', 200)], indicators })
  })

  it('chưa tải xong thì khóa công cụ và không lưu', async () => {
    let finish!: (settings: ChartSettings) => void
    feed.getChartSettings.mockReturnValue(new Promise<ChartSettings>((resolve) => (finish = resolve)))
    open()
    expect(button('Đường ngang').disabled).toBe(true)
    await draw([])
    expect(feed.saveChartSettings).not.toHaveBeenCalled()
    await act(async () => finish(saved))
    await ready()
    expect(props().drawings).toEqual(saved.drawings)
    expect(feed.saveChartSettings).not.toHaveBeenCalled()
  })

  it('đổi bản vẽ thì lưu theo cặp', async () => {
    open()
    await ready()
    await draw([...saved.drawings, line('b', 200)])
    expect(feed.saveChartSettings).toHaveBeenLastCalledWith(
      'BTCUSDT',
      expect.objectContaining({ drawings: [...saved.drawings, line('b', 200)] }),
    )
    expect(props().drawings).toHaveLength(2)
  })

  it('đổi chỉ báo thì lưu cả chỉ báo lẫn bản vẽ, hộp thoại nói lưu theo tài khoản', async () => {
    const { user } = open()
    await ready()
    await user.click(button('Chỉ báo'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('lưu theo tài khoản')
    const def = INDICATORS[0]
    const wasOn = defaultIndicatorConfig()[def.name].on
    await user.click(within(dialog).getByRole('checkbox', { name: def.label }))
    await user.click(within(dialog).getByRole('button', { name: 'Áp dụng' }))
    expect(feed.saveChartSettings).toHaveBeenLastCalledWith(
      'BTCUSDT',
      expect.objectContaining({
        drawings: saved.drawings,
        indicators: expect.objectContaining({ [def.name]: expect.objectContaining({ on: !wasOn }) }),
      }),
    )
  })

  it('lưu hỏng thì báo "Chưa lưu được bản vẽ"', async () => {
    feed.saveChartSettings.mockRejectedValue(new Error('đầy bộ nhớ'))
    open()
    await ready()
    await draw([line('b', 200)])
    expect(await screen.findByText(/Chưa lưu được bản vẽ/)).toBeTruthy()
  })

  it('tải hỏng thì "Thử lại", không lưu đè', async () => {
    feed.getChartSettings.mockRejectedValueOnce(new Error('hỏng'))
    const { user } = open()
    const retry = await screen.findByRole('button', { name: 'Thử lại' })
    expect(button('Đường ngang').disabled).toBe(true)
    await draw([])
    expect(feed.saveChartSettings).not.toHaveBeenCalled()
    await user.click(retry)
    await ready()
    expect(props().drawings).toEqual(saved.drawings)
  })

  it('chọn công cụ, vẽ xong một hình thì về "Chọn"', async () => {
    const { user } = open()
    await ready()
    expect(pressed('Chọn')).toBe('true')
    await user.click(button('Đường ngang'))
    expect(pressed('Đường ngang')).toBe('true')
    expect(pressed('Chọn')).toBe('false')
    expect(props().tool).toBe('horizontalStraightLine')
    await act(async () => props().onToolDone())
    expect(props().tool).toBeNull()
    expect(pressed('Chọn')).toBe('true')
  })

  it('"Xóa mọi hình" hỏi trước rồi mới xóa và lưu', async () => {
    const { user } = open()
    await ready()
    await user.click(button('Xóa mọi hình'))
    const dialog = await confirmDialog()
    expect(props().drawings).toEqual(saved.drawings)
    expect(feed.saveChartSettings).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: /^Xóa/ }))
    await waitFor(() => expect(props().drawings).toEqual([]))
    expect(feed.saveChartSettings).toHaveBeenLastCalledWith('BTCUSDT', expect.objectContaining({ drawings: [] }))
  })
})

describe('khách', () => {
  it('vẽ được, giữ theo cặp khi mở lại màn, không gọi nguồn dữ liệu', async () => {
    const first = open('SOLUSDT')
    await ready()
    await draw([line('g', 50)])
    expect(props().drawings).toEqual([line('g', 50)])
    first.unmount()

    const other = open('ETHUSDT')
    expect(props().drawings).toEqual([])
    other.unmount()

    open('SOLUSDT')
    expect(props().drawings).toEqual([line('g', 50)])
    expect(feed.getChartSettings).not.toHaveBeenCalled()
    expect(feed.saveChartSettings).not.toHaveBeenCalled()
  })

  it('đăng nhập giữa chừng thì tải lại theo tài khoản', async () => {
    feed.getChartSettings.mockResolvedValue(saved)
    open()
    await ready()
    expect(feed.getChartSettings).not.toHaveBeenCalled()
    setSnapshot({ session: { username: 'manh' } })
    await waitFor(() => expect(props().drawings).toEqual(saved.drawings))
    expect(feed.getChartSettings).toHaveBeenCalledWith('BTCUSDT')
  })
})
