import { cn } from 'cn'

export interface DistributionSeries {
  label: string
  tone: 'up' | 'down' | 'neutral' | 'info' | 'warning'
  bins: { from_pct: number; to_pct: number; count: number }[]
}

const TONE_BG: Record<DistributionSeries['tone'], string> = {
  up: 'bg-up',
  down: 'bg-down',
  neutral: 'bg-muted-foreground',
  info: 'bg-info',
  warning: 'bg-warning',
}

const pct = (value: number) => `${value.toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`

/** Biểu đồ cột phân phối. Mọi chuỗi phải dùng chung một bộ khoảng liền nhau, rộng bằng nhau. */
export function DistributionChart({ label, series }: { label: string; series: DistributionSeries[] }) {
  const max = Math.max(0, ...series.flatMap((s) => s.bins.map((bin) => bin.count)))
  if (max === 0) return <p className="py-6 text-center text-xs text-muted-foreground">Chưa có lần nào.</p>

  const bins = series[0].bins
  const first = bins[0].from_pct
  const zeroAt = (-first / (bins[bins.length - 1].to_pct - first)) * 100
  const several = series.length > 1

  return (
    <div className="flex flex-col gap-2">
      <div role="img" aria-label={label} className="relative flex h-32 border-b">
        {bins.map((bin, index) => (
          <div key={bin.from_pct} className="flex flex-1 gap-px px-px">
            {series.map((s) => {
              const { count } = s.bins[index]
              return (
                // Phần tử cao hết khung để khoảng có ít hoặc không có lần nào vẫn rê chuột xem được.
                <div
                  key={s.label}
                  title={`${several ? `${s.label} · ` : ''}${pct(bin.from_pct)} đến ${pct(bin.to_pct)}: ${count} lần`}
                  className="flex h-full flex-1 items-end"
                >
                  <div
                    className={cn('w-full', count > 0 && 'min-h-px', several ? TONE_BG[s.tone] : bin.from_pct < 0 ? 'bg-down' : 'bg-up')}
                    style={{ height: `${(count / max) * 100}%` }}
                  />
                </div>
              )
            })}
          </div>
        ))}
        {zeroAt >= 0 && zeroAt <= 100 && (
          <div className="pointer-events-none absolute inset-y-0 w-px bg-foreground/50" style={{ left: `${zeroAt}%` }} />
        )}
      </div>
      {several && (
        <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          {series.map((s) => (
            <li key={s.label} className="flex items-center gap-1.5">
              <span className={cn('size-2 rounded-full', TONE_BG[s.tone])} />
              {s.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
