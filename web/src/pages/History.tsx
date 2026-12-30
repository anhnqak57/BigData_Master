// W-HIS-01 Lịch sử và thống kê đột biến.
import { useState } from 'react'
import { EventTable } from '@/components/history/EventTable'
import { ReturnCard } from '@/components/history/ReturnCard'
import { HeatLegend, SpikeHeatmap } from '@/components/history/SpikeHeatmap'
import { SymbolBars } from '@/components/history/SymbolBars'
import { VolumeProfileCard } from '@/components/history/VolumeProfileCard'
import { Card, StateNote } from '@/components/parts'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { feed, IS_MOCK, useFeed } from '@/lib/feed'
import { day, DIRECTION_VI, num } from '@/lib/format'
import { MINUTE_MS, type Direction, type SpikeQuery } from '@/lib/types'
import { useAsync, type Async } from '@/lib/useAsync'

const DAY_MS = 1440 * MINUTE_MS
const PAGE_SIZE = 50
const ALL = 'all'
const RANGES = [['30', '30 ngày qua'], ['7', '7 ngày qua'], ['today', 'Hôm nay']]

function Filter(props: { label: string; value: string; options: string[][]; onChange: (value: string) => void }) {
  return (
    <Select value={props.value} onValueChange={props.onChange}>
      <SelectTrigger aria-label={props.label} className="min-w-36 bg-card">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {props.options.map(([value, text]) => (
          <SelectItem key={value} value={value}>{text}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Ba trạng thái của một khối: có dữ liệu, lỗi, đang tải. */
function Loaded<T>({ state, children }: { state: Async<T>; children: (data: T) => React.ReactNode }) {
  // Xét lỗi trước: useAsync vẫn giữ dữ liệu cũ khi lần tải gần nhất hỏng.
  if (state.error) return <StateNote onRetry={state.reload}>Không tải được dữ liệu.</StateNote>
  if (state.data !== undefined) return children(state.data)
  return <StateNote>Đang tải…</StateNote>
}

function HistoryData({ range, symbol, direction }: { range: string; symbol: string; direction: string }) {
  const { closed_ms } = useFeed()
  const [page, setPage] = useState(0)

  const query = (): SpikeQuery => {
    const to_ms = closed_ms + MINUTE_MS
    return {
      // "Hôm nay" tính từ nửa đêm theo giờ máy, như màn Giám sát, để hai số khớp nhau (AT-04).
      from_ms: range === 'today' ? new Date(Date.now()).setHours(0, 0, 0, 0) : to_ms - Number(range) * DAY_MS,
      to_ms,
      symbol: symbol === ALL ? undefined : symbol,
      direction: direction === ALL ? undefined : (direction as Direction),
    }
  }
  const stats = useAsync(() => feed.getSpikeStats(query(), -new Date().getTimezoneOffset()), [closed_ms])
  // Số trang đi cùng kết quả, để trong lúc tải trang mới không ghi số của nó trên các dòng cũ.
  const events = useAsync(
    async () => ({ ...(await feed.getSpikeEvents(query(), { offset: page * PAGE_SIZE, limit: PAGE_SIZE })), page }),
    [closed_ms, page],
  )
  const none = <StateNote>Không có đột biến nào khớp bộ lọc.</StateNote>

  return (
    <>
      {stats.data && !stats.error && (
        <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
          <span className="font-mono text-sm text-foreground">{num(stats.data.total)} đột biến</span>
          {stats.data.total > 0 && <span>{IS_MOCK ? 'Dữ liệu từ' : 'Sự kiện từ'} {day(stats.data.data_from_ms)} đến {day(stats.data.data_to_ms)}</span>}
          {/* Trừ một phút vì nến đầu của đúng 30 ngày có thể chưa trọn. */}
          {IS_MOCK && stats.data.data_to_ms - stats.data.data_from_ms < 30 * DAY_MS - MINUTE_MS && (
            <span className="text-warning">Đang tích lũy dữ liệu, mới có từ {day(stats.data.data_from_ms)}</span>
          )}
        </p>
      )}

      <div className="flex flex-wrap gap-4">
        <Card title="Số đột biến theo giờ × thứ" className="min-w-[640px] flex-1" actions={<HeatLegend />}>
          <Loaded state={stats}>{(data) => <SpikeHeatmap counts={data.by_weekday_hour} />}</Loaded>
        </Card>
        <Card title="Số đột biến theo cặp" className="max-h-72 w-[380px]">
          <Loaded state={stats}>{(data) => (data.total ? <SymbolBars rows={data.by_symbol} /> : none)}</Loaded>
        </Card>
      </div>

      <div className="flex flex-wrap gap-4">
        {stats.data && !stats.error ? (
          <ReturnCard groups={stats.data.returns} />
        ) : (
          <Card title="Biến động giá sau đột biến" className="min-w-[480px] flex-1">
            <Loaded state={stats}>{() => null}</Loaded>
          </Card>
        )}
        <VolumeProfileCard symbol={symbol === ALL ? 'BTCUSDT' : symbol} />
      </div>

      <Card title="Sự kiện gần nhất" className="shrink-0">
        <Loaded state={events}>
          {({ total, events: rows, page: shown }) =>
            total === 0 ? (
              none
            ) : (
              <>
                <EventTable events={rows} />
                <div className="flex items-center justify-end gap-3 text-xs text-muted-foreground">
                  <span>Trang {num(shown + 1)} / {num(Math.ceil(total / PAGE_SIZE))}</span>
                  <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                    Trang trước
                  </Button>
                  <Button variant="secondary" size="sm" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>
                    Trang sau
                  </Button>
                </div>
              </>
            )
          }
        </Loaded>
      </Card>
    </>
  )
}

export function History() {
  const [range, setRange] = useState('30')
  const [symbol, setSymbol] = useState(ALL)
  const [direction, setDirection] = useState(ALL)
  const pairs = feed.symbols().map(({ symbol }) => [symbol, symbol])

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      <div className="flex flex-wrap gap-2">
        <Filter label="Khoảng thời gian" value={range} options={RANGES} onChange={setRange} />
        <Filter label="Cặp" value={symbol} options={[[ALL, 'Tất cả cặp'], ...pairs]} onChange={setSymbol} />
        <Filter label="Hướng" value={direction} options={[[ALL, 'Mọi hướng'], ...Object.entries(DIRECTION_VI)]} onChange={setDirection} />
      </div>
      {/* Đổi bộ lọc thì dựng lại: về trang đầu và không để số liệu của bộ lọc cũ trên màn. */}
      <HistoryData key={`${range}|${symbol}|${direction}`} range={range} symbol={symbol} direction={direction} />
    </div>
  )
}
