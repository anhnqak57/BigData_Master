import { MINUTE_MS, type Bar } from '@/lib/types'

interface ForecastFields {
  volume_forecast: number | null
  volume_forecast_low: number | null
  volume_forecast_high: number | null
  volume_vs_forecast: number | null
  price_forecast_15m: number | null
  price_forecast_15m_rmse: number | null
}

// Omit để khi Bar đã có các trường này thì kiểu thật được dùng.
export type TestBar = Bar & Omit<ForecastFields, keyof Bar>

/** Đầu một giờ tròn, nên cũng là đầu khung 5 và 15 phút. */
export const T0 = 1_797_386_400_000

/** Một nến 1 phút đã đóng, đủ lịch sử, chưa có mô hình. */
export function makeBar(patch: Partial<TestBar> = {}): TestBar {
  const bar = {
    symbol: 'BTCUSDT',
    window_start_ms: T0,
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    quote_volume: 100_000,
    trade_count: 200,
    taker_buy_quote_volume: 50_000,
    taker_buy_ratio: 0.5,
    history_bars: 60,
    volume_z: 0.5,
    volume_ratio: 1.1,
    trade_count_ratio: 1,
    avg_trade_size_ratio: 1,
    return_pct: 0.5,
    return_z: 0.4,
    anomaly_score: null,
    up_prob_15m: null,
    volume_forecast: null,
    volume_forecast_low: null,
    volume_forecast_high: null,
    volume_vs_forecast: null,
    price_forecast_15m: null,
    price_forecast_15m_rmse: null,
    closed: true,
  }
  return { ...bar, ...patch }
}

/** `count` nến liền phút, cũ trước mới sau; `patch.window_start_ms` là phút của nến đầu. */
export function makeSeries(count: number, patch: Partial<TestBar> = {}): TestBar[] {
  const start = patch.window_start_ms ?? T0
  return Array.from({ length: count }, (_, i) => makeBar({ ...patch, window_start_ms: start + i * MINUTE_MS }))
}
