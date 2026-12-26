import { cn } from 'cn'
import { useState } from 'react'
import { StateNote } from '@/components/parts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { feed } from '@/lib/feed'
import { num } from '@/lib/format'
import { describeConditions, describeScope } from '@/lib/rules'
import { FeedError, type UserRule } from '@/lib/types'

const message = (cause: unknown) => (cause instanceof FeedError ? cause.message : 'Không gửi được, hãy thử lại.')

function DeleteButton({ rule, onDeleted }: { rule: UserRule; onDeleted: (ruleId: string) => void }) {
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    setError(null)
    try {
      await feed.deleteRule(rule.rule_id)
      onDeleted(rule.rule_id)
    } catch (cause) {
      setError(message(cause))
    }
  }

  return (
    <Dialog onOpenChange={() => setError(null)}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="xs" aria-label={`Xóa quy tắc ${rule.name}`}>
          Xóa
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Xóa quy tắc {rule.name}?</DialogTitle>
          <DialogDescription>Quy tắc ngừng báo. Các cảnh báo đã phát vẫn được giữ.</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Hủy</Button>
          </DialogClose>
          <Button variant="destructive" onClick={remove}>
            Xóa quy tắc
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function RuleList(props: {
  rules: UserRule[]
  selectedId: string | undefined
  onSelect: (rule: UserRule) => void
  onChanged: () => void
  onDeleted: (ruleId: string) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const allSymbols = feed.symbols().length

  async function toggle(ruleId: string, enabled: boolean) {
    setError(null)
    try {
      await feed.setRuleEnabled(ruleId, enabled)
      props.onChanged()
    } catch (cause) {
      setError(message(cause))
    }
  }

  if (!props.rules.length) return <StateNote>Chưa có quy tắc nào.</StateNote>

  return (
    <>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <ul className="flex min-h-0 flex-col gap-2 overflow-auto">
        {props.rules.map((rule) => {
          const selected = rule.rule_id === props.selectedId
          return (
            <li key={rule.rule_id} className={cn('flex items-start gap-2 rounded-lg border p-3', selected && 'border-ring bg-muted')}>
              <button type="button" aria-current={selected} className="min-w-0 flex-1 text-left" onClick={() => props.onSelect(rule)}>
                <span className="block truncate text-[13px] font-medium">{rule.name}</span>
                <span className="mt-1 block font-mono text-xs break-words text-muted-foreground">{describeConditions(rule)}</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {describeScope(rule.scope, allSymbols)} · chờ {num(rule.cooldown_minutes)} phút
                </span>
              </button>
              <div className="flex shrink-0 flex-col items-end gap-2">
                <Switch
                  aria-label={`Bật quy tắc ${rule.name}`}
                  checked={rule.enabled}
                  // Rãnh mặc định cùng màu nền dòng đang chọn nên công tắc tắt mất rãnh.
                  className="dark:data-unchecked:bg-ring/50"
                  onCheckedChange={(enabled) => toggle(rule.rule_id, enabled)}
                />
                <DeleteButton rule={rule} onDeleted={props.onDeleted} />
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}
