import type { Horizon, ReturnDistribution } from './types'

const BINS = 20
/** Biên trên của dải phân phối (±%) theo số phút. */
const LIMIT_PCT: Record<Horizon, number> = { 5: 1, 15: 2, 60: 4 }

/** 20 khoảng đều nửa mở [from, to); giá trị ngoài dải dồn vào khoảng đầu hoặc cuối, null bị bỏ qua. */
export function distribution(horizon: Horizon, returns: (number | null)[]): ReturnDistribution {
  const limit = LIMIT_PCT[horizon]
  const half = BINS / 2
  const bins = Array.from({ length: BINS }, (_, i) => ({
    from_pct: ((i - half) * limit) / half,
    to_pct: ((i - half + 1) * limit) / half,
    count: 0,
  }))
  const values = returns.filter((value): value is number => value !== null)
  for (const value of values) {
    const index = Math.floor((value * half) / limit) + half
    bins[Math.min(BINS - 1, Math.max(0, index))].count++
  }
  const count = values.length
  return {
    horizon,
    count,
    mean_pct: count ? values.reduce((sum, value) => sum + value, 0) / count : null,
    up_ratio: count ? values.filter((value) => value > 0).length / count : null,
    bins,
  }
}
