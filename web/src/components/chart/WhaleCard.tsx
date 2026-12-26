// Thẻ "Cá voi gần đây" của W-CHT-01.
import { cn } from 'cn'
import { Link } from 'react-router'
import { Caret, Card, StateNote } from '@/components/parts'
import { dayTime, DIRECTION_TEXT, DIRECTION_VI, num } from '@/lib/format'
import type { Alert } from '@/lib/types'

export function WhaleCard({ symbol, whales }: { symbol: string; whales: Alert[] }) {
  return (
    <Card title="Cá voi gần đây">
      {whales.length === 0 ? (
        <StateNote className="py-3">Chưa có lệnh cá voi nào của cặp này.</StateNote>
      ) : (
        <div className="flex flex-col">
          {whales.map((whale, i) => (
            <Link
              key={whale.alert_id}
              to={`/chart/${symbol}?t=${whale.event_time_ms}`}
              className={cn('flex items-center justify-between gap-3 py-1.5 text-xs hover:bg-muted/40', i > 0 && 'border-t')}
            >
              <span className="font-mono text-muted-foreground">{dayTime(whale.event_time_ms)}</span>
              <span className={cn('flex items-center gap-1.5', DIRECTION_TEXT[whale.direction])}>
                <Caret direction={whale.direction} />
                {DIRECTION_VI[whale.direction]}
              </span>
              <span className="font-mono">{num(whale.metrics.quote_quantity)} USDT</span>
            </Link>
          ))}
        </div>
      )}
    </Card>
  )
}
