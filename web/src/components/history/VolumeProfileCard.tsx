// H3: mức khối lượng thường của từng giờ (trung vị và phân vị 95 trên 30 ngày).
import { cn } from 'cn'
import { Card, StateNote } from '@/components/parts'
import { feed, useFeed } from '@/lib/feed'
import { num, time } from '@/lib/format'
import { MINUTE_MS } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

export function VolumeProfileCard({ symbol }: { symbol: string }) {
  // Giờ hiện tại lấy theo nến đóng gần nhất, nên dấu trên biểu đồ tự chuyển khi sang giờ mới.
  const { closed_ms } = useFeed()
  const baseline = useAsync(() => feed.getVolumeBaseline(symbol), [symbol])
  const now = new Date(closed_ms + MINUTE_MS)

  let body
  if (baseline.data === undefined) {
    body = baseline.error ? (
      <StateNote onRetry={baseline.reload}>Không tải được hồ sơ khối lượng.</StateNote>
    ) : (
      <StateNote>Đang tải…</StateNote>
    )
  } else {
    const hours = baseline.data
      .map((row) => {
        const start = new Date(now).setUTCHours(row.hour_utc, 0, 0, 0)
        const local = new Date(start)
        return { ...row, label: time(start), order: local.getHours() * 60 + local.getMinutes() }
      })
      .sort((a, b) => a.order - b.order)
    const max = Math.max(0, ...hours.flatMap((row) => [row.median, row.p95]))
    const height = (value: number) => (max ? (value / max) * 100 : 0)

    body =
      max === 0 ? (
        <StateNote>Chưa có dữ liệu khối lượng.</StateNote>
      ) : (
        <div className="flex flex-col gap-1">
          <div className="relative h-32 border-b">
            <ol aria-label={`Khối lượng USDT theo giờ của ${symbol}`} className="flex h-full">
              {hours.map((row) => {
                const current = row.hour_utc === now.getUTCHours()
                const text = `${row.label}${current ? ' (giờ hiện tại)' : ''} · trung vị ${num(row.median)} USDT · p95 ${num(row.p95)} USDT`
                return (
                  <li key={row.hour_utc} title={text} aria-current={current ? 'time' : undefined} className="flex h-full flex-1 items-end px-px">
                    <span className="sr-only">{text}</span>
                    <span
                      aria-hidden
                      className={cn('w-full rounded-t-[2px]', current ? 'bg-info' : 'bg-info/60')}
                      style={{ height: `${height(row.median)}%` }}
                    />
                  </li>
                )
              })}
            </ol>
            <svg aria-hidden viewBox="0 0 24 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full overflow-visible">
              <polyline
                points={hours.map((row, index) => `${index + 0.5},${100 - height(row.p95)}`).join(' ')}
                fill="none"
                className="stroke-warning"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </div>
          <div aria-hidden className="grid grid-cols-8 font-mono text-[11px] text-muted-foreground">
            {hours.filter((_, index) => index % 3 === 0).map((row) => (
              <span key={row.hour_utc}>{row.label}</span>
            ))}
          </div>
          <ul className="flex justify-end gap-3 text-xs text-muted-foreground">
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-[2px] bg-info" />
              Trung vị
            </li>
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="h-0.5 w-3 bg-warning" />
              p95
            </li>
          </ul>
        </div>
      )
  }

  return (
    <Card title={`Hồ sơ khối lượng theo giờ · ${symbol}`} className="min-w-[480px] flex-1">
      {body}
    </Card>
  )
}
