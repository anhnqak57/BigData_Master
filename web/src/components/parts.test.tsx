// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { Field } from '@/components/parts'
import { Switch } from '@/components/ui/switch'

describe('Field', () => {
  test('nhãn gắn với ô nhập và có dòng gợi ý', () => {
    render(
      <Field label="Tên quy tắc" htmlFor="name" hint="Tối đa 60 ký tự">
        <input id="name" />
      </Field>,
    )
    expect(screen.getByLabelText('Tên quy tắc')).toBe(screen.getByRole('textbox'))
    expect(screen.getByText('Tối đa 60 ký tự')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('lỗi được báo bằng role alert', () => {
    render(
      <Field label="Ngưỡng" htmlFor="value" error="Số không hợp lệ.">
        <input id="value" />
      </Field>,
    )
    expect(screen.getByRole('alert').textContent).toContain('Số không hợp lệ.')
  })
})

describe('Switch', () => {
  test('bật và tắt bằng bàn phím', async () => {
    const onCheckedChange = vi.fn()
    render(<Switch aria-label="Bật quy tắc" onCheckedChange={onCheckedChange} />)
    const toggle = screen.getByRole('switch', { name: 'Bật quy tắc' })
    const user = userEvent.setup()

    await user.tab()
    expect(document.activeElement).toBe(toggle)
    await user.keyboard(' ')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await user.keyboard('{Enter}')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(onCheckedChange.mock.calls).toEqual([[true], [false]])
  })
})
