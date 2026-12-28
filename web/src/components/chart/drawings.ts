// Đổi qua lại giữa bản vẽ được lưu và overlay của KLineCharts.
import { registerOverlay, type Overlay, type OverlayCreate } from 'klinecharts'
import type { Drawing, DrawingTool } from '@/lib/types'

const ZONE_COLOR = '#60a5fa'

// KLineCharts không có sẵn hình chữ nhật.
registerOverlay({
  name: 'zone',
  totalStep: 3,
  needDefaultPointFigure: true,
  createPointFigures: ({ coordinates: [a, b] }) =>
    b
      ? [
          {
            type: 'polygon',
            attrs: { coordinates: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] },
            styles: { style: 'stroke_fill', color: `${ZONE_COLOR}26`, borderColor: ZONE_COLOR },
          },
        ]
      : [],
})

export function toOverlay({ id, tool, points }: Drawing) {
  return { id, name: tool, points: points.map((point) => ({ ...point })) } satisfies OverlayCreate
}

/** null khi còn điểm chưa đủ mốc thời gian và giá. */
export function fromOverlay(overlay: Overlay): Drawing | null {
  const points: Drawing['points'] = []
  for (const { timestamp, value } of overlay.points) {
    if (typeof timestamp !== 'number' || typeof value !== 'number') return null
    points.push({ timestamp, value })
  }
  return points.length ? { id: overlay.id, tool: overlay.name as DrawingTool, points } : null
}
