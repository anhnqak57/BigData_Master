import { num } from '@/lib/format'

/** `rows` đã xếp giảm dần theo count. */
export function SymbolBars({ rows }: { rows: { symbol: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((row) => row.count))
  return (
    <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
      {rows.map((row) => (
        <li key={row.symbol} className="flex items-center gap-2 font-mono text-[11px]">
          <span className="w-20 shrink-0">{row.symbol}</span>
          <span className="flex flex-1 items-center gap-2">
            {/* Chừa chỗ cho con số đứng ngay sau cột dài nhất. */}
            <span aria-hidden className="h-3.5 rounded-[2px] bg-info/80" style={{ width: `${(row.count / max) * 80}%` }} />
            <span className="text-muted-foreground">{num(row.count)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
