// W-CHT-01 Biểu đồ một cặp, kèm W-CHT-02 (chọn chỉ báo) và W-CHT-03 (chi tiết sự kiện).
import { cn } from 'cn'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { DrawingToolbar } from '@/components/chart/DrawingToolbar'
import { EventCard } from '@/components/chart/EventCard'
import { IndicatorDialog } from '@/components/chart/IndicatorDialog'
import { defaultIndicatorConfig, type IndicatorConfig } from '@/components/chart/indicators'
import { KChart } from '@/components/chart/KChart'
import { BAND_COLOR, FORECAST_COLOR } from '@/components/chart/layers'
import { ModelCard } from '@/components/chart/ModelCard'
import { WhaleCard } from '@/components/chart/WhaleCard'
import { Caret, StateNote } from '@/components/parts'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { feed, IS_MOCK, useFeed, type SymbolMeta } from '@/lib/feed'
import { compactUsdt, num, signedPct } from '@/lib/format'
import { MINUTE_MS, PERIOD_MINUTES, type Alert, type ChartSettings, type Drawing, type DrawingTool, type Period, type RuleAlert } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

const PERIODS = Object.keys(PERIOD_MINUTES) as Period[]
const DEFAULT_SYMBOL = 'BTCUSDT'

// Khách không có tài khoản nên chỉ báo và bản vẽ chỉ giữ trong bộ nhớ: còn khi đổi màn, mất khi tải lại trang (đặc tả 2.1).
let guestIndicators = defaultIndicatorConfig()
const guestDrawings = new Map<string, Drawing[]>()
const NO_DRAWINGS: Drawing[] = []

type Settings = { drawings: Drawing[]; indicators: IndicatorConfig }

/** Bản vẽ và chỉ báo của một cặp: theo tài khoản khi đã đăng nhập, trong bộ nhớ khi là khách. */
function useChartSettings(symbol: string, signedIn: boolean) {
  const stored = useAsync<ChartSettings | null>(async () => (signedIn ? feed.getChartSettings(symbol) : null), [symbol, signedIn])
  const [edited, setEdited] = useState<Settings | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const loaded = useMemo<Settings | null>(() => {
    const data = signedIn ? stored.data : { drawings: guestDrawings.get(symbol) ?? NO_DRAWINGS, indicators: guestIndicators }
    // Trộn với mặc định để chỉ báo thêm sau này không làm hỏng cấu hình đã lưu.
    return data ? { drawings: data.drawings, indicators: { ...defaultIndicatorConfig(), ...data.indicators } } : null
  }, [signedIn, stored.data, symbol])
  const current = edited ?? loaded

  const change = (patch: Partial<Settings>) => {
    // Chưa tải xong thì không lưu, nếu không sẽ ghi đè dữ liệu đã có.
    if (!current) return
    const next = { ...current, ...patch }
    setEdited(next)
    if (signedIn) {
      feed.saveChartSettings(symbol, next).then(
        () => setSaveFailed(false),
        () => setSaveFailed(true),
      )
    } else {
      guestDrawings.set(symbol, next.drawings)
      guestIndicators = next.indicators
    }
  }

  return {
    ready: current !== null,
    drawings: current?.drawings ?? NO_DRAWINGS,
    indicators: current?.indicators ?? guestIndicators,
    loadFailed: current === null && stored.error,
    saveFailed,
    reload: stored.reload,
    change,
  }
}

function LivePrice({ meta, changePct, span, price }: { meta: SymbolMeta; changePct: number | undefined; span: string; price?: number }) {
  const [last, setLast] = useState<number>()
  useEffect(() => feed.onBar(meta.symbol, '1m', (bar) => setLast(bar.close)), [meta.symbol])
  const tone = changePct === undefined || changePct === 0 ? '' : changePct > 0 ? 'text-up' : 'text-down'
  return (
    <div className="flex items-baseline gap-3">
      <span className={cn('font-mono text-[22px] font-medium', tone)}>
        {last === undefined && price === undefined ? '—' : num(last ?? price!, meta.price_precision)}
      </span>
      {changePct !== undefined && (
        <span className={cn('flex items-center gap-1.5 font-mono text-[13px]', tone)}>
          <Caret direction={changePct >= 0 ? 'buy' : 'sell'} />
          {signedPct(changePct)} · {span}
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

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-0.5 w-2.5" style={{ backgroundColor: color }} />
      {label}
    </span>
  )
}

function ChartView({ meta, focusMs }: { meta: SymbolMeta; focusMs: number | null }) {
  const { symbol } = meta
  const navigate = useNavigate()
  const { alerts, closed_ms, session, my_alerts } = useFeed()
  const signedIn = session !== null
  const [period, setPeriod] = useState<Period>('1m')
  const settings = useChartSettings(symbol, signedIn)
  const [tool, setTool] = useState<DrawingTool | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const ticker = useAsync(() => feed.getTicker(symbol), [symbol, closed_ms])

  const minutes = ticker.data?.minutes
  const span = minutes && minutes < 1440 ? num(minutes) + ' nến 1m' : '24h'

  // Cảnh báo trực tiếp chỉ giữ 48 giờ còn nến có 30 ngày, nên đột biến cũ hơn phải đọc từ lịch sử.
  const history = useAsync(
    () => feed.getSpikeEvents({ symbol, from_ms: 0, to_ms: closed_ms + MINUTE_MS }, { offset: 0, limit: Number.MAX_SAFE_INTEGER }),
    [symbol, closed_ms],
  )
  const own = useMemo(() => {
    const live = alerts.filter((alert) => alert.symbol === symbol)
    const ids = new Set(live.map((alert) => alert.alert_id))
    const older = (history.data?.events ?? [])
      .map((event): Alert => ({
        alert_id: `VOLUME_SPIKE|${event.symbol}|${event.window_start_ms}`,
        alert_type: 'VOLUME_SPIKE',
        symbol: event.symbol,
        event_time_ms: event.window_start_ms,
        severity: event.severity,
        direction: event.direction,
        kind: event.kind,
        metrics: { volume_z: event.volume_z, quote_volume: event.quote_volume },
      }))
      // Cửa sổ trực tiếp có ở cả hai nguồn.
      .filter((alert) => !ids.has(alert.alert_id))
    // Cả hai nguồn đều mới nhất đứng đầu, và lịch sử chỉ thêm những lần cũ hơn.
    return [...live, ...older]
  }, [alerts, history.data, symbol])
  const spikes = own.filter((alert) => alert.alert_type === 'VOLUME_SPIKE')
  const whales = own.filter((alert) => alert.alert_type === 'WHALE').slice(0, 6)

  // Mở từ một cảnh báo thì xem đúng sự kiện đó; mở thẳng thì xem lần đột biến gần nhất của cặp.
  const [picked, setPicked] = useState<number | null>(focusMs)
  const selectedMs = picked ?? spikes[0]?.event_time_ms ?? null
  // Đột biến khối lượng được ưu tiên; phút không có thì hiện cảnh báo loại khác để khớp nơi người dùng bấm vào.
  const inMinute = (alert: Alert) => selectedMs !== null && alert.event_time_ms >= selectedMs && alert.event_time_ms < selectedMs + MINUTE_MS
  const selectedAlert = spikes.find(inMinute) ?? own.find(inMinute)
  const otherAlerts = own.filter((alert) => alert !== selectedAlert && inMinute(alert))
  const ownRuleAlerts = useMemo(() => {
    if (!signedIn || selectedMs === null) return [] as RuleAlert[]
    const end = selectedMs + MINUTE_MS
    return my_alerts.filter((item) => item.symbol === symbol && item.event_time_ms >= selectedMs && item.event_time_ms < end)
  }, [my_alerts, selectedMs, signedIn, symbol])
  const models = useAsync(() => IS_MOCK ? feed.getModels() : Promise.resolve([]), [closed_ms])

  const selectCandle = (windowStartMs: number) => {
    // Nến gộp chứa nhiều phút: ưu tiên phút có cảnh báo, không thì lấy phút đầu của nến.
    const end = windowStartMs + PERIOD_MINUTES[period] * MINUTE_MS
    const within = (alert: Alert) => alert.event_time_ms >= windowStartMs && alert.event_time_ms < end
    const ruleHit = signedIn
      ? my_alerts.find((item) => item.symbol === symbol && item.event_time_ms >= windowStartMs && item.event_time_ms < end)
      : undefined
    const inside = spikes.find(within) ?? own.find(within)
    setPicked(inside?.event_time_ms ?? ruleHit?.event_time_ms ?? windowStartMs)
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
        <LivePrice meta={meta} span={span} price={ticker.data?.last} changePct={ticker.data?.change_pct_24h} />
        <div className="flex flex-1 gap-6">
          <Stat label="Giá cao nhất" value={ticker.data ? num(ticker.data.high_24h, meta.price_precision) : '—'} />
          <Stat label="Giá thấp nhất" value={ticker.data ? num(ticker.data.low_24h, meta.price_precision) : '—'} />
          <Stat label="Khối lượng (USDT)" value={ticker.data ? compactUsdt(ticker.data.quote_volume_24h) : '—'} />
        </div>
        <Button variant="secondary" disabled={!settings.ready} onClick={() => setDialogOpen(true)}>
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
            <span className="ml-auto flex items-center gap-3 text-[11px] text-muted-foreground">
              {!IS_MOCK || models.data?.length === 0 ? null : period === '1m' ? (
                <>
                  <LegendItem color={FORECAST_COLOR} label="Giá dự báo" />
                  <LegendItem color={BAND_COLOR} label="Khối lượng dự kiến" />
                </>
              ) : (
                'Dự báo chỉ có ở khung 1m'
              )}
            </span>
          </header>
          {settings.loadFailed && (
            <StateNote className="flex-none border-b py-2" onRetry={settings.reload}>
              Không tải được bản vẽ và chỉ báo đã lưu.
            </StateNote>
          )}
          {settings.saveFailed && (
            <p role="alert" className="border-b px-3 py-1.5 text-xs text-destructive">
              Chưa lưu được bản vẽ và chỉ báo.
            </p>
          )}
          <div className="flex min-h-0 flex-1">
            <DrawingToolbar
              tool={tool}
              disabled={!settings.ready}
              onPick={setTool}
              onClear={() => {
                setTool(null)
                settings.change({ drawings: [] })
              }}
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <KChart
                symbol={symbol}
                pricePrecision={meta.price_precision}
                period={period}
                indicators={settings.indicators}
                alerts={own}
                focusMs={focusMs}
                onSelectTime={selectCandle}
                drawings={settings.drawings}
                tool={tool}
                onDrawingsChange={(drawings) => settings.change({ drawings })}
                onToolDone={() => setTool(null)}
              />
            </div>
          </div>
        </section>

        <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto [&>*]:shrink-0">
          <ModelCard symbol={symbol} closedMs={closed_ms} />
          <EventCard
            symbol={symbol}
            selectedMs={selectedMs}
            alert={selectedAlert}
            others={otherAlerts}
            ownAlerts={ownRuleAlerts}
            closedMs={closed_ms}
            history={history.data ? undefined : history}
          />
          {(IS_MOCK || whales.length > 0) && <WhaleCard symbol={symbol} whales={whales} />}
        </aside>
      </div>

      <IndicatorDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        value={settings.indicators}
        persisted={signedIn}
        onApply={(indicators) => settings.change({ indicators })}
      />
    </>
  )
}

export function ChartPage() {
  const username = useFeed().session?.username
  const { symbol = feed.symbols()[0]?.symbol ?? DEFAULT_SYMBOL } = useParams()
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
  // Đổi cặp, mở một sự kiện khác hoặc đổi tài khoản là một lượt xem mới: dựng lại để bỏ lựa chọn và vị trí cuộn cũ.
  return <ChartView key={`${symbol}|${focusMs}|${username ?? ''}`} meta={meta} focusMs={focusMs} />
}
