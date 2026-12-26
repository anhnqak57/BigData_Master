// Các khối nhỏ dùng chung, dựng theo component cùng tên ở trang "Thư viện · Component" của file Figma.
import { cn } from 'cn'
import type { ReactNode } from 'react'
import caretDown from '@/assets/caret-down.svg'
import caretUp from '@/assets/caret-up.svg'
import { Button } from '@/components/ui/button'
import { SEVERITY_VI } from '@/lib/format'
import type { Direction, Severity } from '@/lib/types'

export function Card(props: { title: string; actions?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn('flex min-h-0 flex-col gap-3 rounded-lg border bg-card p-4', props.className)}>
      <header className="flex min-h-4 shrink-0 items-center justify-between gap-3">
        <h2 className="text-[13px] font-semibold">{props.title}</h2>
        {props.actions}
      </header>
      {props.children}
    </section>
  )
}

export function SeverityBadge({ level }: { level: Severity }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-2 py-0.5 text-xs font-medium',
        level === 'high' ? 'bg-severity-high-bg text-severity-high' : 'bg-severity-medium-bg text-severity-medium',
      )}
    >
      {SEVERITY_VI[level]}
    </span>
  )
}

/** Mũi tên hướng mua hoặc bán. "Hai chiều" không có mũi tên. */
export function Caret({ direction }: { direction: Direction }) {
  if (direction === 'mixed') return null
  return <img src={direction === 'buy' ? caretUp : caretDown} alt="" width={8} height={8} className="shrink-0" />
}

export function KeyValueRow(props: { label: string; value: ReactNode; tone?: string; divider?: boolean }) {
  return (
    <div className={cn('flex items-center justify-between gap-3 py-1.5 text-xs', props.divider !== false && 'border-t')}>
      <span className="text-muted-foreground">{props.label}</span>
      <span className={cn('font-mono', props.tone)}>{props.value}</span>
    </div>
  )
}

/** Trạng thái rỗng, đang tải hoặc lỗi của một khối nội dung (đặc tả 3.1). */
export function StateNote(props: { children: ReactNode; onRetry?: () => void; className?: string }) {
  return (
    <div
      role="status"
      className={cn('flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center text-xs text-muted-foreground', props.className)}
    >
      <p>{props.children}</p>
      {props.onRetry && (
        <Button variant="secondary" size="sm" onClick={props.onRetry}>
          Thử lại
        </Button>
      )}
    </div>
  )
}

/** Ô nhập có nhãn. Ô bên trong phải mang `id` trùng `htmlFor`. */
export function Field(props: { label: string; htmlFor: string; error?: string | null; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.htmlFor} className="text-xs font-medium">
        {props.label}
      </label>
      {props.children}
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
      {props.error && (
        <p role="alert" className="text-xs text-destructive">
          {props.error}
        </p>
      )}
    </div>
  )
}
