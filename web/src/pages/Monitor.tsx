// W-MON-01 Giám sát trực tiếp: cặp nào vừa đột biến, toàn thị trường đang thế nào?
import { cn } from 'cn'
import { Link } from 'react-router'
import caretDown from '@/assets/caret-down.svg'
import caretUp from '@/assets/caret-up.svg'
import { AlertPanel } from '@/components/monitor/AlertPanel'
import { Heatmap, HeatScale } from '@/components/monitor/Heatmap'
import { Card, StateNote } from '@/components/parts'
import { feed, IS_MOCK, useFeed } from '@/lib/feed'
import { compactUsdt, day, num, time, timeSeconds } from '@/lib/format'
import type { ModelId, ModelInfo, Overview } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

const HEATMAP_MINUTES = 45

function Kpi(props: { label: string; value: string; delta?: { text: string; up: boolean }; note?: string }) {
  return (
    <div className="flex flex-1 flex-col gap-1.5 rounded-lg border bg-card p-4">
      <span className="text-xs text-muted-foreground">{props.label}</span>
      <span className="font-mono text-2xl font-medium">{props.value}</span>
      {props.note && <span className="text-xs text-muted-foreground">{props.note}</span>}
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
  const { markets } = useFeed()
  const o = overview
  const alertDiff = o && o.alerts_yesterday !== null ? o.alerts_today - o.alerts_yesterday : null
  const volumeDiff =
    o?.quote_volume_24h != null && o.quote_volume_prev_24h ? (o.quote_volume_24h / o.quote_volume_prev_24h - 1) * 100 : null
  const whaleDiff = o ? o.whales_1h - o.whales_prev_1h : null
  const delta = (diff: number | null, text: (abs: number) => string) =>
    diff === null || diff === 0 ? undefined : { text: text(Math.abs(diff)), up: diff > 0 }
  return (
    <div className="flex shrink-0 gap-3">
      <Kpi
        label="Cảnh báo hôm nay"
        value={o ? num(o.alerts_today) : '—'}
        note={o?.spikes_today ? `trong đó ${num(o.spikes_today)} đột biến khối lượng` : undefined}
        delta={delta(alertDiff, (n) => `${num(n)} so với hôm qua cùng giờ`)}
      />
      <Kpi
        label="Cặp nóng nhất 1 giờ qua"
        value={o?.hottest?.symbol ?? '—'}
        delta={
          o?.hottest ? { text: `z = ${num(o.hottest.volume_z, 1)} lúc ${time(o.hottest.window_start_ms)}`, up: true } : undefined
        }
      />
      {markets ? <Kpi label="Cặp theo dõi" value={num(markets.length)} /> : <Kpi
        label="Khối lượng 24h (USDT)"
        value={o?.quote_volume_24h != null ? compactUsdt(o.quote_volume_24h) : '—'}
        delta={delta(volumeDiff, (n) => `${num(n, 1)}% so với 24 giờ trước`)}
      />}
      <Kpi
        label="Cá voi 1 giờ qua"
        value={o ? num(o.whales_1h) : '—'}
        delta={delta(whaleDiff, (n) => `${num(n)} so với giờ trước`)}
      />
    </div>
  )
}

// Đặc tả 9.2: nơi hiện kết quả mô hình phải kèm chỉ số trên tập kiểm tra và ngày huấn luyện.
function modelLine(models: ModelInfo[], id: ModelId, label: string, key: 'auc' | 'silhouette'): string {
  const model = models.find((m) => m.id === id)
  const value = model?.metrics[key]
  if (!model || value === undefined) return `${label}: chưa có mô hình`
  return `${label} ${num(value, 2)} (huấn luyện ${day(model.trained_at_ms)})`
}

export function Monitor() {
  const { closed_ms, markets, trades } = useFeed()
  // Số tổng quan và lịch nhiệt đổi theo từng nến đã đóng, nên tải lại mỗi khi có nến mới đóng.
  const overview = useAsync(() => feed.getOverview(), [closed_ms])
  const market = useAsync(() => feed.getMarket(HEATMAP_MINUTES), [closed_ms])
  const clusters = useAsync(() => feed.getClusters(), [closed_ms])
  const models = useAsync(() => IS_MOCK ? feed.getModels() : Promise.resolve([]), [closed_ms])

  return (
    <>
      {overview.error && !overview.data ? (
        <StateNote onRetry={overview.reload} className="flex-none rounded-lg border bg-card">
          Không tải được số tổng quan.
        </StateNote>
      ) : (
        <Kpis overview={overview.data} />
      )}
      <div className="flex min-h-0 flex-1 gap-4">
        <Card
          title="Khối lượng theo phút · Z-score"
          className="flex-1"
          actions={<HeatScale />}
        >
          {!IS_MOCK ? null : clusters.data?.length === 0 ? (
            <p className="text-xs text-muted-foreground">Chưa có mô hình phân cụm</p>
          ) : clusters.data && models.data ? (
            <p className="text-xs text-muted-foreground">
              {modelLine(models.data, 'm1_anomaly', 'M1 AUC', 'auc')} ·{' '}
              {modelLine(models.data, 'm3_clusters', 'M3 silhouette', 'silhouette')}
            </p>
          ) : (
            (clusters.error || models.error) && (
              <StateNote
                className="flex-none py-0"
                onRetry={() => {
                  clusters.reload()
                  models.reload()
                }}
              >
                Không tải được thông tin mô hình.
              </StateNote>
            )
          )}
          {market.data ? (
            <Heatmap prices={markets} market={market.data} closedMs={closed_ms} span={HEATMAP_MINUTES} clusters={clusters.data ?? []} />
          ) : market.error ? (
            <StateNote onRetry={market.reload}>Không tải được lịch nhiệt.</StateNote>
          ) : (
            <StateNote>Đang tải lịch nhiệt…</StateNote>
          )}
        </Card>

        <div className="flex w-[420px] shrink-0 flex-col gap-4">
          <AlertPanel />
          {!!trades?.length && (
            <Card title="Giao dịch mới" actions={<span className="text-xs text-muted-foreground">Giá trị (USDT)</span>} className="shrink-0">
              <div>
                {trades.map((trade) => (
                  <Link key={trade.symbol + trade.id} to={'/chart/' + trade.symbol}
                    className="flex items-center gap-4 border-t py-2 font-mono text-xs hover:bg-muted">
                    <span className="text-muted-foreground">{timeSeconds(trade.ts)}</span>
                    <span>{trade.symbol}</span>
                    <span className={cn('ml-auto', trade.side === 'buy' ? 'text-up' : 'text-down')}>
                      {trade.side === 'buy' ? 'Mua' : 'Bán'} · {num(trade.price * trade.qty, 2)}
                    </span>
                  </Link>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  )
}
