// H2: giá đi đâu sau các đột biến, tách theo hướng hoặc kiểu.
import { useState } from 'react'
import { DistributionChart, type DistributionSeries } from '@/components/charts/DistributionChart'
import { Card } from '@/components/parts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { DIRECTION_VI, KIND_VI, num, signedPct } from '@/lib/format'
import type { ReturnGroup } from '@/lib/types'

const HORIZONS = [5, 15, 60]
const TONE: Record<ReturnGroup['value'], DistributionSeries['tone']> = {
  buy: 'up',
  sell: 'down',
  mixed: 'neutral',
  large_orders: 'info',
  crowd: 'warning',
}
const nameOf = (group: ReturnGroup) => (group.by === 'direction' ? DIRECTION_VI[group.value] : KIND_VI[group.value])

export function ReturnCard({ groups }: { groups: ReturnGroup[] }) {
  const [horizon, setHorizon] = useState('15')
  const [by, setBy] = useState<ReturnGroup['by']>('direction')
  const shown = groups.flatMap((group) => {
    const data = group.horizons.find((item) => item.horizon === Number(horizon))
    return group.by === by && data ? [{ ...data, label: nameOf(group), tone: TONE[group.value] }] : []
  })

  return (
    <Card
      title="Biến động giá sau đột biến"
      className="min-w-[480px] flex-1"
      actions={
        <Select value={by} onValueChange={(value) => setBy(value as ReturnGroup['by'])}>
          <SelectTrigger size="sm" aria-label="Tách theo" className="min-w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="direction">Hướng</SelectItem>
            <SelectItem value="kind">Kiểu</SelectItem>
          </SelectContent>
        </Select>
      }
    >
      <Tabs value={horizon} onValueChange={setHorizon}>
        <TabsList aria-label="Sau đột biến">
          {HORIZONS.map((minutes) => (
            <TabsTrigger key={minutes} value={String(minutes)}>
              {minutes} phút
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={horizon} className="flex flex-col gap-3">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {shown.map((item) => (
              <li key={item.label}>
                <span className="font-medium">{item.label}</span>
                <span className="text-muted-foreground">
                  {' '}
                  · {num(item.count)} lần · TB {item.mean_pct === null ? '—' : signedPct(item.mean_pct)}
                </span>
              </li>
            ))}
          </ul>
          {/* Nhóm không có khoảng nào sẽ làm lệch trục chung của biểu đồ. */}
          <DistributionChart
            label={`Phân phối biến động giá sau ${horizon} phút`}
            series={shown.filter((item) => item.bins.length > 0)}
          />
          <p className="text-xs text-muted-foreground">Biến động giá chưa tính phí và trượt giá.</p>
        </TabsContent>
      </Tabs>
    </Card>
  )
}
