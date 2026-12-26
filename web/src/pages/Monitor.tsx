// W-MON-01 Giám sát trực tiếp: cặp nào vừa đột biến, toàn thị trường đang thế nào?
import { cn } from 'cn'
import { Link, useNavigate } from 'react-router'
import caretDown from '@/assets/caret-down.svg'
import caretUp from '@/assets/caret-up.svg'
import { Card, Caret, SeverityBadge, StateNote } from '@/components/parts'
import { feed, useFeed } from '@/lib/feed'
import { alertDetail, alertLabel, compactUsdt, DIRECTION_TEXT, num, time } from '@/lib/format'
import { MINUTE_MS, type Alert, type Bar, type Overview } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

const HEATMAP_MINUTES = 45
const ALERT_ROWS = 50

function Kpi(props: { label: string; value: string; delta?: { text: string; up: boolean } }) {
  return (
    <div className="flex flex-1 flex-col gap-1.5 rounded-lg border bg-card p-4">
      <span className="text-xs text-muted-foreground">{props.label}</span>
      <span className="font-mono text-2xl font-medium">{props.value}</span>
      <span className={cn('flex h-4 items-center gap-1.5 text-xs', props.delta?.up ? 'text-up' : 'text-down')}>
        {props.delta && (
          <>
            <img src={props.delta.up ? caretUp : caretDown} alt="" width={8} height={8} />
            {props.delta.text}
          </>
        )}
      </span>
    </div>
  )
}

function Kpis({ overview }: { overview: Overview | undefined }) {
  const o = overview
  const alertDiff = o && o.alerts_yesterday !== null ? o.alerts_today - o.alerts_yesterday : null
  const volumeDiff =
    o && o.quote_volume_prev_24h ? (o.quote_volume_24h / o.quote_volume_prev_24h - 1) * 100 : null
  const whaleDiff = o ? o.whales_1h - o.whales_prev_1h : null
  const delta = (diff: number | null, text: (abs: number) => string) =>
    diff === null || diff === 0 ? undefined : { text: text(Math.abs(diff)), up: diff > 0 }
  return (
    <div className="flex shrink-0 gap-3">
      <Kpi
        label="Cảnh báo hôm nay"
        value={o ? num(o.alerts_today) : '—'}
        delta={delta(alertDiff, (n) => `${num(n)} so với hôm qua cùng giờ`)}
      />
      <Kpi
        label="Cặp nóng nhất 1 giờ qua"
        value={o?.hottest?.symbol ?? '—'}
        delta={
          o?.hottest ? { text: `z = ${num(o.hottest.volume_z, 1)} lúc ${time(o.hottest.window_start_ms)}`, up: true } : undefined
        }
      />
      <Kpi
        label="Khối lượng 24h (USDT)"
        value={o ? compactUsdt(o.quote_volume_24h) : '—'}
        delta={delta(volumeDiff, (n) => `${num(n, 1)}% so với 24 giờ trước`)}
      />
      <Kpi
        label="Cá voi 1 giờ qua"
        value={o ? num(o.whales_1h) : '—'}
        delta={delta(whaleDiff, (n) => `${num(n)} so với giờ trước`)}
      />
    </div>
  )
}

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

function Heatmap({ market, closedMs }: { market: Record<string, Bar[]>; closedMs: number }) {
  const navigate = useNavigate()
  const minutes = Array.from({ length: HEATMAP_MINUTES }, (_, i) => closedMs - (HEATMAP_MINUTES - 1 - i) * MINUTE_MS)
  const columns = { gridTemplateColumns: `84px repeat(${HEATMAP_MINUTES}, minmax(0, 1fr))` }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[3px] overflow-auto">
      {Object.entries(market).map(([symbol, bars]) => {
        const byMinute = new Map(bars.map((bar) => [bar.window_start_ms, bar]))
        return (
          <div key={symbol} className="grid min-h-4 flex-1 items-stretch gap-[3px]" style={columns}>
            <span className="self-center font-mono text-[11px] text-muted-foreground">{symbol}</span>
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

function AlertRow({ alert }: { alert: Alert }) {
  return (
    <Link
      to={`/chart/${alert.symbol}?t=${alert.event_time_ms}`}
      className="flex items-center justify-between gap-3 border-b py-2.5 hover:bg-muted/40"
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-2">
          <span className="text-[13px] font-semibold">{alert.symbol}</span>
          <span className={cn('flex items-center gap-1.5 text-xs', DIRECTION_TEXT[alert.direction])}>
            <Caret direction={alert.direction} />
            {alertLabel(alert)}
          </span>
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">{alertDetail(alert)}</span>
      </span>
      <SeverityBadge level={alert.severity} />
    </Link>
  )
}

export function Monitor() {
  const { alerts, closed_ms, status } = useFeed()
  // Số tổng quan và lịch nhiệt đổi theo từng nến đã đóng, nên tải lại mỗi khi có nến mới đóng.
  const overview = useAsync(() => feed.getOverview(), [closed_ms])
  const market = useAsync(() => feed.getMarket(HEATMAP_MINUTES), [closed_ms])

  return (
    <>
      <Kpis overview={overview.data} />
      <div className="flex min-h-0 flex-1 gap-4">
        <Card
          title="Tổng quan thị trường · z-score khối lượng theo phút"
          className="flex-1"
          actions={
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
              Thấp
              {[...HEAT_LEVELS].reverse().map((level) => (
                <span key={level.from} className={cn('size-3 rounded-[2px]', level.cell)} />
              ))}
              Cao
            </span>
          }
        >
          {market.data ? (
            <Heatmap market={market.data} closedMs={closed_ms} />
          ) : market.error ? (
            <StateNote onRetry={market.reload}>Không tải được lịch nhiệt.</StateNote>
          ) : (
            <StateNote>Đang tải lịch nhiệt…</StateNote>
          )}
        </Card>

        <Card title="Cảnh báo" className="w-[420px] shrink-0">
          {status.state === 'connecting' ? (
            <StateNote>Đang tải cảnh báo…</StateNote>
          ) : status.state === 'error' ? (
            <StateNote>Không tải được cảnh báo.</StateNote>
          ) : alerts.length === 0 ? (
            <StateNote>Chưa có cảnh báo. Cảnh báo xuất hiện sau khi một nến 1 phút đóng và vượt ngưỡng.</StateNote>
          ) : (
            <div className="-my-1 min-h-0 flex-1 overflow-y-auto pr-1" aria-live="polite">
              {alerts.slice(0, ALERT_ROWS).map((alert) => (
                <AlertRow key={alert.alert_id} alert={alert} />
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  )
}
