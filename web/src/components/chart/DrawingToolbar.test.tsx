// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import type { DrawingTool } from '@/lib/types'
import { DrawingToolbar } from './DrawingToolbar'

const TOOLS: [string, DrawingTool][] = [
  ['Đường xu hướng', 'segment'],
  ['Đường ngang', 'horizontalStraightLine'],
  ['Vùng chữ nhật', 'zone'],
  ['Fibonacci', 'fibonacciLine'],
]

function setup(tool: DrawingTool | null = null, disabled = false) {
  const onPick = vi.fn()
  const onClear = vi.fn()
  render(<DrawingToolbar tool={tool} disabled={disabled} onPick={onPick} onClear={onClear} />)
  return { user: userEvent.setup(), onPick, onClear }
}

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const pressed = (name: string) => button(name).getAttribute('aria-pressed')
const dialog = () => screen.queryByRole('dialog') ?? screen.queryByRole('alertdialog')

describe('DrawingToolbar', () => {
  test('chưa chọn công cụ thì "Chọn" đang được nhấn', () => {
    setup()
    expect(pressed('Chọn')).toBe('true')
    for (const [name] of TOOLS) expect(pressed(name)).toBe('false')
  })

  test.each(TOOLS)('nút %s chọn công cụ %s', async (name, tool) => {
    const { user, onPick } = setup()
    await user.click(button(name))
    expect(onPick).toHaveBeenCalledExactlyOnceWith(tool)
  })

  test.each(TOOLS)('công cụ đang dùng là %s thì chỉ nút đó được nhấn', (name, tool) => {
    setup(tool)
    expect(pressed(name)).toBe('true')
    expect(pressed('Chọn')).toBe('false')
    for (const [other] of TOOLS) if (other !== name) expect(pressed(other)).toBe('false')
  })

  test('nút "Chọn" bỏ công cụ vẽ', async () => {
    const { user, onPick } = setup('segment')
    await user.click(button('Chọn'))
    expect(onPick).toHaveBeenCalledExactlyOnceWith(null)
  })

  test('xóa mọi hình phải hỏi trước rồi mới xóa', async () => {
    const { user, onClear } = setup()
    await user.click(button('Xóa mọi hình'))
    expect(onClear).not.toHaveBeenCalled()
    await user.click(within(dialog()!).getByRole('button', { name: /^Xóa/ }))
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(dialog()).toBeNull()
  })

  test('đóng hộp hỏi thì không xóa gì', async () => {
    const { user, onClear } = setup()
    await user.click(button('Xóa mọi hình'))
    expect(dialog()).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(dialog()).toBeNull()
    expect(onClear).not.toHaveBeenCalled()
  })

  test('khi bị khóa thì không vẽ và không xóa được', async () => {
    const { user, onPick } = setup(null, true)
    for (const [name] of TOOLS) {
      expect(button(name).disabled).toBe(true)
      await user.click(button(name))
    }
    expect(button('Xóa mọi hình').disabled).toBe(true)
    expect(onPick).not.toHaveBeenCalled()
  })
})
