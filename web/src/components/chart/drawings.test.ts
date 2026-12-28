// @vitest-environment jsdom
// KLineCharts đọc `window` ngay khi import nên tệp này cần jsdom dù không vẽ component.
import { getSupportedOverlays, type Overlay } from 'klinecharts'
import { describe, expect, test } from 'vitest'
import { MINUTE_MS, type Drawing, type DrawingTool } from '@/lib/types'
import { T0 } from '@/test/bars'
import { fromOverlay, toOverlay } from './drawings'

const first = { timestamp: T0, value: 100 }
const second = { timestamp: T0 + 30 * MINUTE_MS, value: 104.5 }

const drawings: Drawing[] = [
  { id: 'd1', tool: 'segment', points: [first, second] },
  { id: 'd2', tool: 'horizontalStraightLine', points: [first] },
  { id: 'd3', tool: 'zone', points: [first, second] },
  { id: 'd4', tool: 'fibonacciLine', points: [first, second] },
]

/** Overlay như KLineCharts trả về trong sự kiện; chỉ các trường mà việc đổi ngược cần. */
const overlay = (name: DrawingTool, points: object[]) => ({ id: 'd9', name, points }) as unknown as Overlay

describe('drawings', () => {
  test('đăng ký hình zone còn thiếu trong KLineCharts', () => {
    expect(getSupportedOverlays()).toContain('zone')
  })

  test.each(drawings)('$tool đổi sang overlay rồi đổi ngược ra đúng như cũ', (drawing) => {
    const created = toOverlay(drawing)
    expect(created).toMatchObject({ id: drawing.id, name: drawing.tool, points: drawing.points })
    expect(fromOverlay(created as unknown as Overlay)).toEqual(drawing)
  })

  test('chỉ giữ mốc thời gian và giá của mỗi điểm', () => {
    const points = [
      { ...first, dataIndex: 3 },
      { ...second, dataIndex: 33 },
    ]
    expect(fromOverlay(overlay('segment', points))).toEqual({ id: 'd9', tool: 'segment', points: [first, second] })
  })

  test.each([
    ['chưa có điểm nào', []],
    ['một điểm thiếu giá', [first, { timestamp: second.timestamp }]],
    ['một điểm thiếu thời gian', [first, { value: second.value }]],
  ])('%s thì chưa phải bản vẽ', (_case, points) => {
    expect(fromOverlay(overlay('segment', points))).toBeNull()
  })
})
