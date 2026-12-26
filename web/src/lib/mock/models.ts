// Bản giả lập của M1 đến M4b: điểm trên từng nến, danh sách phiên bản và cụm coin.
// Công thức chỉ để màn có số hợp lý, không phải mô hình thật.
import type { Alert, Bar, ClusterId, CoinCluster, ModelInfo } from '../types'
import { BASELINE_BARS } from './rule'

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

/** Điền các trường mô hình cho nến đã đóng. `history` như ở withMetrics; thiếu lịch sử thì để null. */
export function scoreBar(bar: Bar, history: Bar[]): void {
  if (bar.volume_z === null) return
  let volume = 0
  let volumeCount = 0
  let squares = 0
  let returnCount = 0
  for (let i = Math.max(0, history.length - BASELINE_BARS); i < history.length; i++) {
    const { quote_volume, return_pct } = history[i]
    if (i >= history.length - 10) {
      volume += quote_volume
      volumeCount++
    }
    if (return_pct !== null) {
      squares += return_pct ** 2
      returnCount++
    }
  }
  const returnZ = bar.return_z ?? 0
  bar.anomaly_score = sigmoid(1.2 * (0.6 * Math.max(0, bar.volume_z) + 0.4 * Math.abs(returnZ) - 3.2))
  bar.up_prob_15m = sigmoid(0.8 * (bar.taker_buy_ratio - 0.5) + 0.05 * returnZ)

  const forecast = volume / volumeCount
  bar.volume_forecast = forecast
  bar.volume_forecast_low = forecast * Math.exp(-0.5)
  bar.volume_forecast_high = forecast * Math.exp(0.5)
  bar.volume_vs_forecast = bar.quote_volume / forecast

  // Sai số 15 phút suy từ độ dao động gần đây; sàn nhỏ để dải không bao giờ rộng bằng 0.
  const swing = Math.max(0.01, Math.sqrt((squares / returnCount) * 15))
  bar.price_forecast_15m = bar.close * (1 + (bar.return_pct ?? 0) / 500)
  bar.price_forecast_15m_rmse = (bar.close * swing) / 100
}

/** RMSE của M4a tính trên log khối lượng, của M4b theo % giá, để so chung được giữa các cặp. */
export function modelRegistry(trained_at_ms: number): ModelInfo[] {
  const version = new Date(trained_at_ms).toISOString().slice(0, 10)
  const model = (id: ModelInfo['id'], metrics: ModelInfo['metrics'], baseline_rmse: number | null = null) =>
    ({ id, version, trained_at_ms, metrics, baseline_rmse })
  return [
    model('m1_anomaly', { auc: 0.87 }),
    model('m2_up_15m', { auc: 0.55, accuracy: 0.53 }),
    model('m3_clusters', { silhouette: 0.46 }),
    model('m4a_volume', { rmse: 0.38 }, 0.52),
    // M4b cố ý chưa hơn "giá không đổi" để màn có dịp báo điều đó (đặc tả 9.2).
    model('m4b_price', { rmse: 0.43 }, 0.41),
  ]
}

/** Thay cho K-Means: xếp theo độ biến động rồi chia ba phần gần bằng nhau. */
export function clusterCoins(market: Map<string, Bar[]>, alerts: Alert[]): CoinCluster[] {
  const names: ClusterId[] = ['stable', 'medium', 'volatile']
  return [...market]
    .map(([symbol, bars]) => {
      const returns = bars.flatMap((bar) => (bar.return_pct === null ? [] : [bar.return_pct]))
      const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length
      const spikes = alerts.filter((a) => a.symbol === symbol && a.alert_type === 'VOLUME_SPIKE').length
      return {
        symbol,
        return_std_pct: Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length),
        avg_quote_volume: bars.reduce((sum, bar) => sum + bar.quote_volume, 0) / bars.length,
        spikes_per_day: (spikes * 1440) / bars.length,
      }
    })
    .sort((a, b) => a.return_std_pct - b.return_std_pct)
    .map((coin, i, all) => ({ ...coin, cluster: names[Math.floor((i * names.length) / all.length)] }))
}
