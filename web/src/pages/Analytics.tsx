import { useState } from 'react'
import { Link } from 'react-router'
import { Card, KeyValueRow, StateNote } from '@/components/parts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { feed, useFeed } from '@/lib/feed'
import { dayTime, num } from '@/lib/format'
import { request, rows } from '@/lib/httpFeed'
import { useAsync } from '@/lib/useAsync'

type Correlation = { symbol_a: string; symbol_b: string; pearson: number }
type Rule = { rule_id: string; antecedent: string[]; consequent: string[]; confidence: number; lift: number }
type Group = { itemset_id: string; items: string[]; freq: number; support: number }
type Candle = { open_time_ms: number; indicators: Record<string, number | null> | null }

const fields = [
  ['sma_20', 'SMA 20'], ['ema_12', 'EMA 12'], ['ema_26', 'EMA 26'], ['rsi_14', 'RSI 14'],
  ['macd', 'MACD'], ['macd_signal', 'Đường tín hiệu'], ['macd_histogram', 'Histogram'],
  ['boll_upper', 'Bollinger trên'], ['boll_lower', 'Bollinger dưới'],
]

function Results({ symbol, period }: { symbol: string; period: string }) {
  const { closed_ms } = useFeed()
  const result = useAsync(async () => {
    const [correlations, rules, groups, history] = await Promise.all([
      rows<Correlation>('correlations?symbol=' + symbol + '&period=' + period),
      rows<Rule>('association-rules?limit=10&antecedent=' + symbol),
      rows<Group>('itemsets?limit=15&symbol=' + symbol),
      request<{ data: Candle[] }>('history?interval=1m&symbol=' + symbol),
    ])
    return { correlations, rules, groups: groups.filter((g) => g.items.length > 1).slice(0, 10), candle: history.data.at(-1) }
  }, [symbol, period, closed_ms])
  if (result.error) return <StateNote onRetry={result.reload}>Không tải được kết quả phân tích.</StateNote>
  if (!result.data) return <StateNote>Đang tải…</StateNote>
  const { candle, correlations, rules, groups } = result.data
  const empty = <StateNote>Chưa có dữ liệu.</StateNote>

  return (
    <div className="grid grid-cols-2 gap-4">
      <Card title="Chỉ báo · 1 phút" actions={candle && <Link className="text-xs underline" to={'/chart/' + symbol + '?t=' + candle.open_time_ms}>{dayTime(candle.open_time_ms)}</Link>}>
        <div>{candle?.indicators ? fields.map(([key, label]) => {
          const value = candle.indicators?.[key]
          return <KeyValueRow key={key} label={label} value={value == null ? '—' : value.toLocaleString('vi-VN', { maximumSignificantDigits: 6 })} />
        }) : empty}</div>
      </Card>
      <Card title="Tương quan lợi suất 5 phút · Pearson">
        <div>{correlations.length ? correlations.map((row) => {
          const other = symbol === row.symbol_a ? row.symbol_b : row.symbol_a
          return <Link key={other} to={'/chart/' + other} className="flex items-center gap-4 border-t py-1.5 text-xs hover:bg-muted">
            <span className="w-24">{other}</span>
            <span className="h-1.5 flex-1 rounded bg-muted">
              <span className={'block h-full rounded ' + (row.pearson >= 0 ? 'bg-up' : 'bg-down')} style={{ width: Math.abs(row.pearson) * 100 + '%' }} />
            </span>
            <span className="w-16 text-right font-mono">{num(row.pearson, 3)}</span>
          </Link>
        }) : empty}</div>
      </Card>
      <Card title="Nhóm thường cùng đột biến" actions={<span className="text-xs text-muted-foreground">Số lần · Tần suất</span>}>
        <div>{groups.length ? groups.map((g) => <KeyValueRow key={g.itemset_id} label={g.items.join(' · ')}
          value={num(g.freq) + ' · ' + num(100 * g.support, 2) + '%'} />) : empty}</div>
      </Card>
      <Card title="Luật kết hợp" actions={<span className="text-xs text-muted-foreground">Độ tin cậy · Lift</span>}>
        <div>{rules.length ? rules.map((r) => <KeyValueRow key={r.rule_id} label={r.antecedent.join(' + ') + ' → ' + r.consequent.join(' + ')}
          value={num(100 * r.confidence, 1) + '% · ' + num(r.lift, 2)} />) : empty}</div>
      </Card>
    </div>
  )
}

export function Analytics() {
  const [symbol, setSymbol] = useState(feed.symbols()[0].symbol)
  const [period, setPeriod] = useState('full')
  return (
    <div className="flex flex-col gap-4 overflow-auto">
      <header className="flex items-center gap-4">
        <Select value={symbol} onValueChange={setSymbol}>
          <SelectTrigger aria-label="Cặp giao dịch"><SelectValue /></SelectTrigger>
          <SelectContent>{feed.symbols().map((s) => <SelectItem key={s.symbol} value={s.symbol}>{s.symbol}</SelectItem>)}</SelectContent>
        </Select>
        <Tabs className="ml-auto" value={period} onValueChange={setPeriod}>
          <TabsList aria-label="Kỳ tương quan">
            <TabsTrigger value="7d">7 ngày</TabsTrigger>
            <TabsTrigger value="30d">30 ngày</TabsTrigger>
            <TabsTrigger value="full">Toàn kỳ</TabsTrigger>
          </TabsList>
        </Tabs>
      </header>
      <Results key={symbol + period} symbol={symbol} period={period} />
    </div>
  )
}
