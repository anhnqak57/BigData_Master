import { cn } from 'cn'
import { Link } from 'react-router'
import { Caret, SeverityBadge } from '@/components/parts'
import { dayTime, DIRECTION_TEXT, DIRECTION_VI, KIND_VI, num, signedPct } from '@/lib/format'
import type { SpikeEvent } from '@/lib/types'

const HEADERS: [string, boolean][] = [
  ['Thời gian', false], ['Cặp', false], ['Z-score', true], ['KL (USDT)', true], ['Hướng', false], ['Kiểu', false],
  ['Sau 5 phút', true], ['Sau 15 phút', true], ['Sau 60 phút', true], ['Mức độ', false],
]

function Return({ value }: { value: number | null }) {
  const tone = !value ? 'text-muted-foreground' : value > 0 ? 'text-up' : 'text-down'
  return <td className={cn('px-3 text-right font-mono', tone)}>{value === null ? '—' : signedPct(value)}</td>
}

export function EventTable({ events }: { events: SpikeEvent[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs whitespace-nowrap">
        <thead>
          <tr className="text-muted-foreground">
            {HEADERS.map(([title, numeric]) => (
              <th key={title} scope="col" className={cn('px-3 py-2 font-normal', numeric ? 'text-right' : 'text-left')}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={`${event.symbol}|${event.window_start_ms}`} className="h-9 border-t">
              <td className="px-3 font-mono text-muted-foreground">
                <Link className="hover:text-foreground hover:underline" to={`/chart/${event.symbol}?t=${event.window_start_ms}`}>
                  {dayTime(event.window_start_ms)}
                </Link>
              </td>
              <td className="px-3 font-medium">{event.symbol}</td>
              <td className="px-3 text-right font-mono">{num(event.volume_z, 1)}</td>
              <td className="px-3 text-right font-mono">{num(event.quote_volume)}</td>
              <td className={cn('px-3', DIRECTION_TEXT[event.direction])}>
                <span className="flex items-center gap-1.5">
                  <Caret direction={event.direction} />
                  {DIRECTION_VI[event.direction]}
                </span>
              </td>
              <td className="px-3">{KIND_VI[event.kind]}</td>
              <Return value={event.fwd_return_5m} />
              <Return value={event.fwd_return_15m} />
              <Return value={event.fwd_return_60m} />
              <td className="px-3">
                <SeverityBadge level={event.severity} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
