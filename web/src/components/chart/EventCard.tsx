// W-CHT-03 Chi tiết sự kiện: chỉ số của nến 1 phút đang được chọn.
import { Card, KeyValueRow, SeverityBadge, StateNote } from '@/components/parts'
import { feed, IS_MOCK } from '@/lib/feed'
import { alertDetail, alertLabel, dayTime, DIRECTION_TEXT, num, signedPct } from '@/lib/format'
import { MINUTE_MS, type Alert, type RuleAlert, type SpikeKind } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

/** H2: giá đã đi đâu sau các đột biến cùng cặp, hướng và kiểu trước sự kiện này. */
function SimilarSpikes({ alert, kind }: { alert: Alert; kind: SpikeKind }) {
  const similar = useAsync(
    () => feed.getSimilarSpikes({ symbol: alert.symbol, direction: alert.direction, kind, before_ms: alert.event_time_ms }),
    [alert.alert_id],
  )
  if (similar.data === undefined) {
    return similar.error ? (
      <StateNote onRetry={similar.reload}>Không tải được thống kê đột biến tương tự.</StateNote>
    ) : (
      <StateNote>Đang tải…</StateNote>
    )
  }
  const main = similar.data.find((item) => item.horizon === 15)
  let text = 'Chưa có lần đột biến tương tự nào trước đây.'
  if (main && similar.data.some((item) => item.count > 0)) {
    const mean = (value: number | null) => (value === null ? '—' : signedPct(value, 1))
    const others = similar.data
      .filter((item) => item !== main)
      .map((item) => `sau ${item.horizon} phút ${mean(item.mean_pct)}`)
      .join(', ')
    const few = main.count < 5 ? ' (ít dữ liệu)' : ''
    text = `Đột biến tương tự trước đây (${num(main.count)} lần): sau 15 phút giá trung bình ${mean(main.mean_pct)}; ${others}${few}.`
  }
  return <p className="border-t pt-2 text-xs text-muted-foreground">{text}</p>
}

export function EventCard(props: {
  symbol: string
  selectedMs: number | null
  alert: Alert | undefined
  /** Các cảnh báo còn lại của cùng phút. */
  others?: Alert[]
  /** Cảnh báo quy tắc của người đăng nhập trong phút đang chọn (cùng cặp). */
  ownAlerts?: RuleAlert[]
  closedMs: number
  /** Lịch sử đột biến cũ khi chưa tải được lần nào: lúc đó chưa thể nói là phút này không có cảnh báo. */
  history?: { error: boolean; reload: () => void }
}) {
  const { symbol, selectedMs } = props
  const bar = useAsync(
    async () => {
      if (selectedMs === null) return null
      const [found] = await feed.getBars(symbol, '1m', { before: selectedMs + MINUTE_MS, limit: 1 })
      return found?.window_start_ms === selectedMs ? found : null
    },
    [symbol, selectedMs, props.closedMs],
  )
  const b = bar.data
  const title = selectedMs === null ? 'Sự kiện' : `Sự kiện · ${dayTime(selectedMs)}`

  let body
  if (selectedMs === null) body = <StateNote>Bấm một nến hoặc một cảnh báo để xem chi tiết.</StateNote>
  else if (bar.error) body = <StateNote onRetry={bar.reload}>Không tải được chi tiết nến.</StateNote>
  else if (b === undefined) body = <StateNote>Đang tải…</StateNote>
  else if (b === null) body = <StateNote>Không có nến 1 phút nào ở thời điểm này.</StateNote>
  else {
    const ratioTone = props.alert ? DIRECTION_TEXT[props.alert.direction] : undefined
    const times = (value: number | null) => (value === null ? '—' : `gấp ${num(value, 1)} lần`)
    const unknown = props.alert ? undefined : props.history
    const hasOwn = (props.ownAlerts?.length ?? 0) > 0
    const none =
      props.alert || hasOwn
        ? undefined
        : !unknown
          ? 'Không có cảnh báo'
          : unknown.error
            ? 'Chưa biết'
            : 'Đang tải…'
    body = (
      <div className="flex flex-col">
        {!b.closed && <p className="pb-2 text-xs text-warning">Nến đang chạy. Chỉ số so sánh có sau khi nến đóng.</p>}
        {b.closed && b.volume_z === null && (
          <p className="pb-2 text-xs text-muted-foreground">Đang tích lũy dữ liệu ({b.history_bars}/20 nến lịch sử).</p>
        )}
        <KeyValueRow divider={false} label="Z-score khối lượng" value={b.volume_z === null ? '—' : num(b.volume_z, 1)} />
        <KeyValueRow label="So với mức thường" value={times(b.volume_ratio)} />
        <KeyValueRow label="Khối lượng (USDT)" value={num(b.quote_volume)} />
        <KeyValueRow label="Tỷ lệ mua chủ động" value={`${num(b.taker_buy_ratio * 100)}%`} tone={ratioTone} />
        <KeyValueRow
          label="Quy mô lệnh trung bình"
          value={b.trade_count > 0 ? `${num(b.quote_volume / b.trade_count)} USDT` : '—'}
        />
        <KeyValueRow label="Số lệnh" value={`${num(b.trade_count)}${b.trade_count_ratio === null ? '' : ` · ${times(b.trade_count_ratio)}`}`} />
        <KeyValueRow
          label="Hướng · Kiểu"
          value={props.alert ? alertLabel(props.alert) : (none ?? '—')}
          tone={props.alert ? ratioTone : 'text-muted-foreground'}
        />
        {props.alert && props.alert.alert_type !== 'VOLUME_SPIKE' && <p className="pb-1.5 text-right text-xs text-muted-foreground">{alertDetail(props.alert)}</p>}
        {unknown?.error && <StateNote onRetry={unknown.reload}>Không tải được lịch sử đột biến.</StateNote>}
        {(IS_MOCK || b.anomaly_score !== null) && <KeyValueRow
          label="Điểm bất thường (M1)"
          // Nến đang chạy hoặc thiếu lịch sử cũng không có điểm, dù đã có mô hình.
          value={b.anomaly_score !== null ? num(b.anomaly_score, 2) : b.closed && b.volume_z !== null ? 'chưa có mô hình' : '—'}
        />}
        {props.alert && (
          <div className="flex items-center justify-between border-t py-1.5 text-xs">
            <span className="text-muted-foreground">Mức độ</span>
            <SeverityBadge level={props.alert.severity} />
          </div>
        )}
        {props.others?.map((other) => (
          <div key={other.alert_id} className="flex flex-col gap-1 border-t py-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className={DIRECTION_TEXT[other.direction]}>{alertLabel(other)}</span>
              <SeverityBadge level={other.severity} />
            </div>
            <span className="text-muted-foreground">{alertDetail(other)}</span>
          </div>
        ))}
        {props.ownAlerts?.map((own) => (
          <div key={own.alert_id} className="border-t py-1.5 text-xs text-muted-foreground">
            {own.rule_name}
          </div>
        ))}
        {props.alert?.alert_type === 'VOLUME_SPIKE' && props.alert.kind && (
          // Khóa theo cảnh báo để không hiện số liệu của sự kiện vừa rời đi.
          <SimilarSpikes key={props.alert.alert_id} alert={props.alert} kind={props.alert.kind} />
        )}
      </div>
    )
  }
  return <Card title={title}>{body}</Card>
}
