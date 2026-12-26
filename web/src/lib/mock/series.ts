// Nến thô và lệnh cá voi giả lập. Mỗi phút gieo số theo (cặp, phút) để tải lại trang vẫn thấy cùng một thị trường.
import { MINUTE_MS } from '../types'
import type { RawBar } from './rule'

// [cặp, giá khởi điểm, khối lượng USDT mỗi phút, biến động % mỗi phút]
export const PAIRS: [string, number, number, number][] = [
  ['BTCUSDT', 44_500, 900_000, 0.04],
  ['ETHUSDT', 2_400, 520_000, 0.05],
  ['BNBUSDT', 310, 140_000, 0.05],
  ['XRPUSDT', 0.62, 160_000, 0.06],
  ['TRXUSDT', 0.105, 60_000, 0.04],
  ['SOLUSDT', 98, 300_000, 0.08],
  ['ADAUSDT', 0.52, 90_000, 0.07],
  ['LINKUSDT', 15.2, 80_000, 0.08],
  ['LTCUSDT', 72, 60_000, 0.07],
  ['AVAXUSDT', 36, 85_000, 0.09],
  ['DOTUSDT', 7.1, 50_000, 0.08],
  ['DOGEUSDT', 0.082, 150_000, 0.12],
  ['SHIBUSDT', 0.0000098, 70_000, 0.13],
  ['PEPEUSDT', 0.0000012, 110_000, 0.15],
  ['SUIUSDT', 1.3, 95_000, 0.12],
  ['WIFUSDT', 0.35, 75_000, 0.14],
]

export const WHALE_THRESHOLD = 500_000
const SPIKE_CHANCE = 0.004
// Kéo giá (thang log) về giá khởi điểm để 30 ngày không trôi quá xa.
const PULL = 1 - 1 / 2880

export interface Minute {
  raw: RawBar
  /** Giá trị lệnh lớn nhất của phút nếu đủ ngưỡng cá voi, kèm bên chủ động. */
  whale: { quote: number; buy: boolean } | null
}

/** mulberry32: nhỏ, đủ đều cho dữ liệu giả. */
function prng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Các phút liền nhau của một cặp, bắt đầu từ `startMs`. Giá phụ thuộc đường đi nên hai lần gọi
 * chỉ cho cùng nến khi cùng `startMs`.
 */
export function* series([symbol, basePrice, baseVolume, volatility]: (typeof PAIRS)[number], startMs: number): Generator<Minute, never> {
  let symbolSeed = 0
  for (const char of symbol) symbolSeed = (Math.imul(symbolSeed, 31) + char.charCodeAt(0)) | 0
  let offset = 0
  let open = basePrice
  for (let minuteMs = startMs; ; minuteMs += MINUTE_MS) {
    const random = prng(Math.imul(symbolSeed ^ (minuteMs / MINUTE_MS), 0x9e3779b1))
    const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())

    const spike = random() < SPIKE_CHANCE
    const largeOrders = spike && random() < 0.5
    const side = random() < 0.5 ? 1 : -1
    const volumeMult = Math.exp(gauss() * 0.3) * (spike ? 4 + random() * 8 : 1)
    // Đột biến kiểu lệnh lớn giữ số lệnh gần mức thường; kiểu đám đông thì số lệnh tăng theo khối lượng.
    const countMult = Math.exp(gauss() * 0.15) * (spike ? (largeOrders ? 1.2 : volumeMult) : Math.sqrt(volumeMult))
    const returnPct = gauss() * volatility + (spike ? side * volatility * (2 + random() * 3) : 0)
    offset = offset * PULL + Math.log1p(returnPct / 100)
    const close = basePrice * Math.exp(offset)
    const wick = () => (Math.abs(gauss()) * volatility) / 200
    const quote_volume = baseVolume * volumeMult
    const buyRatio = Math.min(0.95, Math.max(0.05, 0.5 + gauss() * 0.06 + (spike ? side * 0.22 : 0)))
    const raw: RawBar = {
      symbol,
      window_start_ms: minuteMs,
      open,
      close,
      high: Math.max(open, close) * (1 + wick()),
      low: Math.min(open, close) * (1 - wick()),
      quote_volume,
      trade_count: Math.max(1, Math.round((baseVolume / 450) * countMult)),
      taker_buy_quote_volume: quote_volume * buyRatio,
    }
    const largest = quote_volume * 0.4
    yield { raw, whale: largeOrders && largest >= WHALE_THRESHOLD ? { quote: largest, buy: side > 0 } : null }
    open = close
  }
}
