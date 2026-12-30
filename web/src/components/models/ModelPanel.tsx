import { Card, KeyValueRow, StateNote } from '@/components/parts'
import { IS_MOCK } from '@/lib/feed'
import { dayTime, num } from '@/lib/format'
import type { ModelInfo } from '@/lib/types'
import type { Async } from '@/lib/useAsync'

export interface ModelSpec {
  id: ModelInfo['id']
  title: string
  summary: string
  metrics: { key: keyof ModelInfo['metrics']; label: string; digits: number; percent?: boolean }[]
  /** Tên cách đoán đơn giản để so sai số (đặc tả 9.1); chỉ M4a và M4b có. */
  baseline?: string
}

export function ModelPanel({ spec, models }: { spec: ModelSpec; models: Async<ModelInfo[]> }) {
  const model = models.data?.find((m) => m.id === spec.id)
  return (
    <Card title={spec.title}>
      {IS_MOCK && <p className="text-xs text-muted-foreground">{spec.summary}</p>}
      {model ? (
        <Metrics spec={spec} model={model} />
      ) : models.data ? (
        <StateNote>Chưa có mô hình</StateNote>
      ) : models.error ? (
        <StateNote onRetry={models.reload}>Không tải được thông tin mô hình.</StateNote>
      ) : (
        <StateNote>Đang tải…</StateNote>
      )}
    </Card>
  )
}

function Metrics({ spec, model }: { spec: ModelSpec; model: ModelInfo }) {
  const { rmse } = model.metrics
  const worse = model.baseline_rmse !== null && rmse !== undefined && rmse >= model.baseline_rmse
  return (
    <div>
      {spec.metrics.map(({ key, label, digits, percent }) => {
        const value = model.metrics[key]
        const text = value === undefined ? '—' : percent ? `${num(value * 100, digits)}%` : num(value, digits)
        return <KeyValueRow key={key} label={label} value={text} />
      })}
      {spec.baseline && (
        <KeyValueRow
          label={`Cách đoán đơn giản: ${spec.baseline}`}
          value={model.baseline_rmse === null ? '—' : num(model.baseline_rmse, 3)}
        />
      )}
      {IS_MOCK && <KeyValueRow label="Phiên bản" value={model.version} />}
      <p className="border-t pt-2 text-xs text-muted-foreground">{`Huấn luyện ${dayTime(model.trained_at_ms)}`}</p>
      {worse && <p className="pt-2 text-xs text-warning">Mô hình chưa tốt hơn cách đoán đơn giản.</p>}
    </div>
  )
}
