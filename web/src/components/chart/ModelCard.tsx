// Thẻ "Mô hình" của W-CHT-01: kết quả trên nến đã đóng gần nhất, kèm chất lượng của từng mô hình (đặc tả 9.2).
import type { ReactNode } from 'react'
import { Card, StateNote } from '@/components/parts'
import { feed, IS_MOCK } from '@/lib/feed'
import { CLUSTER_VI, day, num } from '@/lib/format'
import { MINUTE_MS, type ModelId, type ModelInfo } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

// Nhãn và số chữ số giữ như màn Mô hình.
function quality({ metrics, baseline_rmse, trained_at_ms }: ModelInfo): string {
  const parts = [
    metrics.auc !== undefined && `AUC ${num(metrics.auc, 2)}`,
    metrics.accuracy !== undefined && `độ chính xác ${num(metrics.accuracy * 100, 1)}%`,
    metrics.silhouette !== undefined && `silhouette ${num(metrics.silhouette, 2)}`,
    metrics.rmse !== undefined && `RMSE ${num(metrics.rmse, 3)}`,
    baseline_rmse !== null && `đoán đơn giản ${num(baseline_rmse, 3)}`,
    `huấn luyện ${day(trained_at_ms)}`,
  ]
  return parts.filter(Boolean).join(' · ')
}

function Result({ label, value, model }: { label: string; value: ReactNode; model: ModelInfo | undefined }) {
  if (!IS_MOCK && (!model || value === '—')) return null
  const rmse = model?.metrics.rmse
  const worse = model != null && model.baseline_rmse !== null && rmse !== undefined && rmse >= model.baseline_rmse
  return (
    <div className="flex flex-col gap-0.5 border-t py-1.5 text-xs first:border-t-0">
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono">{model ? value : 'Chưa có mô hình'}</span>
      </div>
      {model && <p className="text-[11px] text-muted-foreground">{quality(model)}</p>}
      {worse && <p className="text-[11px] text-warning">Mô hình chưa tốt hơn cách đoán đơn giản.</p>}
    </div>
  )
}

export function ModelCard({ symbol, closedMs }: { symbol: string; closedMs: number }) {
  const result = useAsync(async () => {
    const [bars, models, clusters] = await Promise.all([
      feed.getBars(symbol, '1m', { before: closedMs + MINUTE_MS, limit: 1 }),
      feed.getModels(),
      feed.getClusters(),
    ])
    return { bar: bars.at(-1), models, cluster: clusters.find((item) => item.symbol === symbol)?.cluster }
  }, [symbol, closedMs])

  let body
  if (!result.data) {
    body = result.error ? (
      <StateNote onRetry={result.reload}>Không tải được kết quả mô hình.</StateNote>
    ) : (
      <StateNote>Đang tải…</StateNote>
    )
  } else if (result.data.models.length === 0) {
    body = <StateNote className="py-3">Chưa có mô hình.</StateNote>
  } else {
    const { bar, models, cluster } = result.data
    const model = (id: ModelId) => models.find((item) => item.id === id)
    const precision = feed.symbols().find((item) => item.symbol === symbol)?.price_precision ?? 2
    const price = bar?.price_forecast_15m ?? null
    const rmse = bar?.price_forecast_15m_rmse ?? null
    const show = (value: number | null | undefined, format: (value: number) => string) =>
      value == null ? '—' : format(value)
    body = (
      <div className="flex flex-col">
        <Result label="Xác suất giá tăng sau 15 phút" model={model('m2_up_15m')} value={show(bar?.up_prob_15m, (v) => `${num(v * 100)}%`)} />
        <Result label="Điểm bất thường" model={model('m1_anomaly')} value={show(bar?.anomaly_score, (v) => num(v, 2))} />
        <Result label="Khối lượng so với dự báo" model={model('m4a_volume')} value={show(bar?.volume_vs_forecast, (v) => `${num(v, 1)} lần`)} />
        <Result
          label="Giá dự báo sau 15 phút"
          model={model('m4b_price')}
          value={price === null || rmse === null ? '—' : `${num(price, precision)} ± ${num(rmse, precision)}`}
        />
        <Result label="Cụm biến động" model={model('m3_clusters')} value={cluster ? CLUSTER_VI[cluster] : '—'} />
        <p className="border-t pt-2 text-xs text-muted-foreground">Không phải khuyến nghị đầu tư.</p>
      </div>
    )
  }
  return <Card title="Mô hình">{body}</Card>
}
