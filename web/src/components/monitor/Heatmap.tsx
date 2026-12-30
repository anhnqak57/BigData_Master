// Lịch nhiệt cặp × phút theo z-score, nhóm theo cụm coin của M3 (đặc tả W-MON-01).
import { cn } from 'cn'
import type { Snapshot } from '@/lib/feed'
import { Fragment } from 'react'
import { useNavigate } from 'react-router'
import { CLUSTER_VI, num, time } from '@/lib/format'
import { MINUTE_MS, type Bar, type ClusterId, type CoinCluster } from '@/lib/types'

// Năm bậc màu của lịch nhiệt, từ thấp tới cao. Hai bậc cuối trùng ngưỡng mức Vừa (z ≥ 3) và Cao (z ≥ 6).
const HEAT_LEVELS = [
  { from: 6, cell: 'bg-severity-high' },
  { from: 3, cell: 'bg-warning' },
  { from: 2, cell: 'bg-warning/55' },
  { from: 1, cell: 'bg-warning/25' },
  { from: -Infinity, cell: 'bg-muted' },
]

function heatClass(bar: Bar): string {
  if (bar.volume_z === null) return 'bg-muted/40'
  return HEAT_LEVELS.find((level) => bar.volume_z! >= level.from)!.cell
}

export function HeatScale() {
  return (
    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
      Thấp
      {[...HEAT_LEVELS].reverse().map((level) => (
        <span key={level.from} className={cn('size-3 rounded-[2px]', level.cell)} />
      ))}
      Cao
    </span>
  )
}

const CLUSTER_ORDER: ClusterId[] = ['stable', 'medium', 'volatile']

/** Chia cặp theo cụm; cặp chưa được xếp cụm vẫn phải hiện nên dồn vào nhóm cuối. */
function groupSymbols(symbols: string[], clusters: CoinCluster[]): { label: string | null; symbols: string[] }[] {
  if (!clusters.length) return [{ label: null, symbols }]
  const byId = new Map(clusters.map((c) => [c.symbol, c.cluster]))
  return [...CLUSTER_ORDER, undefined]
    .map((id) => ({ label: id ? CLUSTER_VI[id] : 'Chưa xếp cụm', symbols: symbols.filter((s) => byId.get(s) === id) }))
    .filter((group) => group.symbols.length > 0)
}

export function Heatmap(props: { prices?: Snapshot['markets']; market: Record<string, Bar[]>; closedMs: number; span: number; clusters: CoinCluster[] }) {
  const { market, closedMs, span, clusters } = props
  const navigate = useNavigate()
  const minutes = Array.from({ length: span }, (_, i) => closedMs - (span - 1 - i) * MINUTE_MS)
  const columns = { gridTemplateColumns: `${props.prices ? '180px' : '84px'} repeat(${span}, minmax(0, 1fr))` }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[3px] overflow-auto">
      {groupSymbols(Object.keys(market), clusters).map((group) => (
        <Fragment key={group.label ?? 'all'}>
          {group.label && <h3 className="shrink-0 pt-1 text-[11px] text-muted-foreground">{group.label}</h3>}
          {group.symbols.map((symbol) => {
            const value = props.prices?.find((m) => m.symbol === symbol)
            const price = value?.prices.at(-1)
            const bars = market[symbol]
            const byMinute = new Map(bars.map((bar) => [bar.window_start_ms, bar]))
            return (
              <div key={symbol} className="grid min-h-4 flex-1 items-stretch gap-[3px]" style={columns}>
                <button className="flex items-center justify-between pr-3 font-mono text-xs hover:underline"
                  onClick={() => navigate('/chart/' + symbol)}>
                  {symbol}
                  {value && price != null && <span className={price >= (value.first ?? price) ? 'text-up' : 'text-down'}>
                    {price.toLocaleString('vi-VN', { maximumFractionDigits: 8 })}
                  </span>}
                </button>
                {minutes.map((minute) => {
                  const bar = byMinute.get(minute)
                  if (!bar) return <span key={minute} className="rounded-[2px] bg-muted/40" />
                  const z = bar.volume_z === null ? 'đang tích lũy dữ liệu' : `z = ${num(bar.volume_z, 1)}`
                  return (
                    <button
                      key={minute}
                      type="button"
                      title={`${symbol} · ${time(minute)} · ${z}`}
                      aria-label={`${symbol} lúc ${time(minute)}, ${z}`}
                      onClick={() => navigate(`/chart/${symbol}?t=${minute}`)}
                      className={cn('rounded-[2px] outline-offset-1 hover:outline hover:outline-foreground', heatClass(bar))}
                    />
                  )
                })}
              </div>
            )
          })}
        </Fragment>
      ))}
      <div className="grid shrink-0 gap-[3px] pt-1 font-mono text-[10px] text-muted-foreground" style={columns}>
        <span />
        {minutes.map((minute, i) => (
          <span key={minute} className="whitespace-nowrap">
            {i % 10 === 0 ? time(minute) : ''}
          </span>
        ))}
      </div>
    </div>
  )
}
