import { useState } from 'react'
import { DistributionChart } from '@/components/charts/DistributionChart'
import { Card, StateNote } from '@/components/parts'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { day, num, signedPct } from '@/lib/format'
import type { BacktestResult } from '@/lib/types'

export type Trial = { status: 'loading' } | { status: 'error' } | { status: 'done'; result: BacktestResult; input: string; noModel: boolean }

function Stat(props: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{props.label}</dt>
      <dd className="font-mono text-2xl">{props.value}</dd>
    </div>
  )
}

function Result({ result, noModel }: { result: BacktestResult; noModel: boolean }) {
  const [horizon, setHorizon] = useState('15')
  const returns = result.returns.find((item) => String(item.horizon) === horizon)
  if (!result.alerts) return <StateNote>{noModel ? 'Chưa đánh giá được quy tắc vì chưa có mô hình.' : 'Không có lần báo nào trong 30 ngày.'}</StateNote>

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Dữ liệu từ {day(result.from_ms)} đến {day(result.to_ms)}
      </p>
      <Tabs value={horizon} onValueChange={setHorizon}>
        <TabsList>
          {result.returns.map((item) => (
            <TabsTrigger key={item.horizon} value={String(item.horizon)}>{item.horizon} phút</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <dl className="flex flex-wrap gap-8">
        <Stat label="Số lần báo" value={num(result.alerts)} />
        <Stat label={`Biến động trung bình sau ${horizon} phút`} value={returns?.mean_pct == null ? '—' : signedPct(returns.mean_pct)} />
        <Stat label={`Tỷ lệ giá tăng sau ${horizon} phút`} value={returns?.up_ratio == null ? '—' : `${num(returns.up_ratio * 100)}%`} />
      </dl>
      <p className="text-xs text-muted-foreground">
        Phân phối biến động giá sau {horizon} phút, chưa tính phí và trượt giá
      </p>
      <DistributionChart
        label={`Phân phối biến động giá sau ${horizon} phút`}
        series={[{ label: 'Lần báo', tone: 'neutral', bins: returns?.bins ?? [] }]}
      />
    </>
  )
}

export function BacktestPanel(props: { trial: Trial; stale: boolean; onRetry: () => void }) {
  const { trial } = props
  return (
    <Card title="Kết quả chạy thử · 30 ngày gần nhất">
      {trial.status === 'loading' && <StateNote>Đang chạy thử…</StateNote>}
      {trial.status === 'error' && <StateNote onRetry={props.onRetry}>Không chạy thử được.</StateNote>}
      {trial.status === 'done' && (
        <>
          {props.stale && <p className="text-xs text-warning">Kết quả của điều kiện trước khi sửa</p>}
          <Result result={trial.result} noModel={trial.noModel} />
        </>
      )}
    </Card>
  )
}
