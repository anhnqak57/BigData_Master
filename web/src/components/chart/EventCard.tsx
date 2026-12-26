// W-CHT-03 Chi tiết sự kiện: chỉ số của nến 1 phút đang được chọn.
import { Card, KeyValueRow, SeverityBadge, StateNote } from '@/components/parts'
import { feed } from '@/lib/feed'
import { alertLabel, dayTime, DIRECTION_TEXT, num } from '@/lib/format'
import { MINUTE_MS, type Alert } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

export function EventCard(props: { symbol: string; selectedMs: number | null; alert: Alert | undefined; closedMs: number }) {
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
          value={props.alert ? alertLabel(props.alert) : 'Không có cảnh báo'}
          tone={props.alert ? ratioTone : 'text-muted-foreground'}
        />
        {props.alert && (
          <div className="flex items-center justify-between border-t py-1.5 text-xs">
            <span className="text-muted-foreground">Mức độ</span>
            <SeverityBadge level={props.alert.severity} />
          </div>
        )}
        <p className="border-t pt-2 text-xs text-muted-foreground">Chưa có thống kê các lần đột biến tương tự trong quá khứ.</p>
      </div>
    )
  }
  return <Card title={title}>{body}</Card>
}
