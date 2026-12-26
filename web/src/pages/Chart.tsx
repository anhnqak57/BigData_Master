// W-CHT-01 Biểu đồ một cặp, kèm W-CHT-02 (chọn chỉ báo) và W-CHT-03 (chi tiết sự kiện).
import { cn } from 'cn'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { IndicatorDialog } from '@/components/chart/IndicatorDialog'
import { defaultIndicatorConfig, type IndicatorConfig } from '@/components/chart/indicators'
import { KChart } from '@/components/chart/KChart'
import { Card, Caret, KeyValueRow, SeverityBadge, StateNote } from '@/components/parts'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { feed, useFeed, type SymbolMeta } from '@/lib/feed'
import { alertLabel, compactUsdt, dayTime, DIRECTION_TEXT, DIRECTION_VI, num, signedPct } from '@/lib/format'
import { MINUTE_MS, PERIOD_MINUTES, type Alert, type Period } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

const PERIODS = Object.keys(PERIOD_MINUTES) as Period[]
const DEFAULT_SYMBOL = 'BTCUSDT'

// Khách không có tài khoản nên chỉ báo chỉ giữ trong bộ nhớ: còn khi đổi màn, mất khi tải lại trang (đặc tả 2.1).
let savedIndicators = defaultIndicatorConfig()

function LivePrice({ meta, changePct }: { meta: SymbolMeta; changePct: number | undefined }) {
  const [last, setLast] = useState<number>()
  useEffect(() => feed.onBar(meta.symbol, '1m', (bar) => setLast(bar.close)), [meta.symbol])
  const tone = changePct === undefined || changePct === 0 ? '' : changePct > 0 ? 'text-up' : 'text-down'
  return (
    <div className="flex items-baseline gap-3">
      <span className={cn('font-mono text-[22px] font-medium', tone)}>
        {last === undefined ? '—' : num(last, meta.price_precision)}
      </span>
      {changePct !== undefined && (
        <span className={cn('flex items-center gap-1.5 font-mono text-[13px]', tone)}>
          <Caret direction={changePct >= 0 ? 'buy' : 'sell'} />
          {signedPct(changePct)} · 24h
        </span>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="font-mono text-xs">{value}</span>
    </div>
  )
}

function EventCard(props: { symbol: string; selectedMs: number | null; alert: Alert | undefined; closedMs: number }) {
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

function ChartView({ meta, focusMs }: { meta: SymbolMeta; focusMs: number | null }) {
  const { symbol } = meta
  const navigate = useNavigate()
  const { alerts, closed_ms } = useFeed()
  const [period, setPeriod] = useState<Period>('1m')
  const [indicators, setIndicators] = useState<IndicatorConfig>(savedIndicators)
  const [dialogOpen, setDialogOpen] = useState(false)
  const ticker = useAsync(() => feed.getTicker(symbol), [symbol, closed_ms])

  const spikes = useMemo(
    () => alerts.filter((alert) => alert.symbol === symbol && alert.alert_type === 'VOLUME_SPIKE'),
    [alerts, symbol],
  )
  const whales = alerts.filter((alert) => alert.symbol === symbol && alert.alert_type === 'WHALE').slice(0, 6)

  // Mở từ một cảnh báo thì xem đúng sự kiện đó; mở thẳng thì xem lần đột biến gần nhất của cặp.
  const [picked, setPicked] = useState<number | null>(focusMs)
  const selectedMs = picked ?? spikes[0]?.event_time_ms ?? null
  const selectedAlert = spikes.find((alert) => alert.event_time_ms === selectedMs)

  const selectCandle = (windowStartMs: number) => {
    // Nến gộp chứa nhiều phút: ưu tiên phút có cảnh báo, không thì lấy phút đầu của nến.
    const end = windowStartMs + PERIOD_MINUTES[period] * MINUTE_MS
    const inside = spikes.find((alert) => alert.event_time_ms >= windowStartMs && alert.event_time_ms < end)
    setPicked(inside?.event_time_ms ?? windowStartMs)
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-6">
        <Select value={symbol} onValueChange={(next) => navigate(`/chart/${next}`)}>
          <SelectTrigger aria-label="Cặp giao dịch" className="h-9 bg-card px-3 text-[15px] font-semibold">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {feed.symbols().map((item) => (
              <SelectItem key={item.symbol} value={item.symbol}>
                {item.symbol}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <LivePrice meta={meta} changePct={ticker.data?.change_pct_24h} />
        <div className="flex flex-1 gap-6">
          <Stat label="Cao 24h" value={ticker.data ? num(ticker.data.high_24h, meta.price_precision) : '—'} />
          <Stat label="Thấp 24h" value={ticker.data ? num(ticker.data.low_24h, meta.price_precision) : '—'} />
          <Stat label="KL 24h (USDT)" value={ticker.data ? compactUsdt(ticker.data.quote_volume_24h) : '—'} />
        </div>
        <Button variant="secondary" onClick={() => setDialogOpen(true)}>
          Chỉ báo
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        <section className="flex min-w-0 flex-1 flex-col rounded-lg border bg-card">
          <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b px-3">
            <Tabs value={period} onValueChange={(value) => setPeriod(value as Period)}>
              <TabsList aria-label="Khung thời gian">
                {PERIODS.map((item) => (
                  <TabsTrigger key={item} value={item} className="px-3 text-xs">
                    {item}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="size-1.5 animate-pulse rounded-full bg-warning" />
              Nến cuối đang chạy, chưa đóng
            </span>
          </header>
          <KChart
            symbol={symbol}
            pricePrecision={meta.price_precision}
            period={period}
            indicators={indicators}
            alerts={spikes}
            focusMs={focusMs}
            onSelectTime={selectCandle}
          />
        </section>

        <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto">
          <Card title="Mô hình">
            <StateNote className="py-3">Chưa có mô hình. Điểm bất thường và dự báo hiện ở đây khi mô hình được nối vào.</StateNote>
          </Card>
          <EventCard symbol={symbol} selectedMs={selectedMs} alert={selectedAlert} closedMs={closed_ms} />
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
        </aside>
      </div>

      <IndicatorDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        value={indicators}
        onApply={(config) => {
          savedIndicators = config
          setIndicators(config)
        }}
      />
    </>
  )
}

export function ChartPage() {
  const { symbol = DEFAULT_SYMBOL } = useParams()
  const [search] = useSearchParams()
  const meta = feed.symbols().find((item) => item.symbol === symbol)
  const t = Number(search.get('t'))
  const focusMs = search.has('t') && Number.isFinite(t) ? t : null

  if (!meta) {
    return (
      <StateNote>
        Không có cặp {symbol}. <Link to="/chart" className="underline">Mở {DEFAULT_SYMBOL}</Link>
      </StateNote>
    )
  }
  // Đổi cặp hoặc mở một sự kiện khác là một lượt xem mới: dựng lại để bỏ lựa chọn và vị trí cuộn cũ.
  return <ChartView key={`${symbol}|${focusMs}`} meta={meta} focusMs={focusMs} />
}
