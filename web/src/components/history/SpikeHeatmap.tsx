import { cn } from 'cn'
import { num } from '@/lib/format'

const WEEKDAYS = [
  ['T2', 'Thứ Hai'], ['T3', 'Thứ Ba'], ['T4', 'Thứ Tư'], ['T5', 'Thứ Năm'],
  ['T6', 'Thứ Sáu'], ['T7', 'Thứ Bảy'], ['CN', 'Chủ nhật'],
]
const LEVELS = ['bg-secondary', 'bg-warning/25', 'bg-warning/50', 'bg-warning', 'bg-down']
const ROW = 'grid grid-cols-[24px_repeat(24,minmax(0,1fr))] items-center gap-0.5'

export function HeatLegend() {
  return (
    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
      Ít
      {LEVELS.map((level) => (
        <span key={level} className={cn('size-3 rounded-[2px]', level)} />
      ))}
      Nhiều
    </span>
  )
}

/** `counts[thứ][giờ]`, thứ 0 là thứ Hai. */
export function SpikeHeatmap({ counts }: { counts: number[][] }) {
  // Tô theo tỷ lệ với ô nhiều nhất, vì số đếm đổi mạnh theo khoảng thời gian đã chọn.
  const max = Math.max(1, ...counts.flat())
  return (
    <div className="flex flex-col gap-0.5">
      {WEEKDAYS.map(([short, name], weekday) => (
        <div key={short} className={ROW}>
          <span aria-hidden className="text-[11px] text-muted-foreground">{short}</span>
          {counts[weekday].map((count, hour) => {
            const label = `${name} ${String(hour).padStart(2, '0')}:00, ${num(count)} đột biến`
            return (
              <span
                key={hour}
                role="img"
                aria-label={label}
                title={label}
                className={cn('h-[22px] rounded-[2px]', LEVELS[Math.ceil((count / max) * (LEVELS.length - 1))])}
              />
            )
          })}
        </div>
      ))}
      <div aria-hidden className={cn(ROW, 'font-mono text-[10px] text-muted-foreground')}>
        <span />
        {[0, 3, 6, 9, 12, 15, 18, 21].map((hour) => (
          <span key={hour} className="col-span-3">{String(hour).padStart(2, '0')}:00</span>
        ))}
      </div>
    </div>
  )
}
