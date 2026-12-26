// Danh sách chỉ báo của W-CHT-02. `name` là tên chỉ báo trong KLineCharts; TBR do KChart.tsx đăng ký.

export interface IndicatorDef {
  name: string
  label: string
  /** main: vẽ chồng lên biểu đồ giá. sub: khung phụ riêng bên dưới. */
  group: 'main' | 'sub'
  params: number[]
  on: boolean
  /** Ghi chú hiện ở cột phải khi chỉ báo không có tham số. */
  note?: string
}

export const INDICATORS: IndicatorDef[] = [
  { name: 'MA', label: 'MA · Trung bình động', group: 'main', params: [20], on: true },
  { name: 'EMA', label: 'EMA · Trung bình động lũy thừa', group: 'main', params: [12, 26], on: false },
  { name: 'BOLL', label: 'BOLL · Dải Bollinger', group: 'main', params: [20, 2], on: true },
  { name: 'VOL', label: 'VOL · Khối lượng', group: 'sub', params: [], on: true, note: 'USDT' },
  { name: 'RSI', label: 'RSI · Sức mạnh tương đối', group: 'sub', params: [14], on: false },
  { name: 'MACD', label: 'MACD', group: 'sub', params: [12, 26, 9], on: false },
  { name: 'TBR', label: 'Tỷ lệ mua chủ động', group: 'sub', params: [], on: true, note: 'taker_buy_ratio' },
]

export type IndicatorConfig = Record<string, { on: boolean; params: number[] }>

export function defaultIndicatorConfig(): IndicatorConfig {
  return Object.fromEntries(INDICATORS.map((def) => [def.name, { on: def.on, params: def.params }]))
}

/**
 * Đọc chuỗi tham số người dùng gõ ("12, 26") thành mảng số.
 * Trả về null khi số lượng tham số không khớp hoặc có giá trị không phải số dương.
 */
export function parseParams(text: string, expected: number): number[] | null {
  if (expected === 0) return []
  const values = text.trim().split(/[\s,;]+/).map(Number)
  return values.length === expected && values.every((value) => Number.isFinite(value) && value > 0) ? values : null
}
