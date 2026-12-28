import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { RULE_METRICS } from '@/lib/rules'
import type { RuleCondition, RuleMetric } from '@/lib/types'

/** Ngưỡng giữ dạng chữ để người dùng gõ dở "-" hay "0," mà không bị mất ký tự. */
export interface ConditionForm {
  key: number
  metric: RuleMetric
  op: RuleCondition['op']
  text: string
}

export function ConditionRow(props: {
  n: number
  condition: ConditionForm
  invalid: boolean
  onChange: (patch: Partial<ConditionForm>) => void
  onRemove: () => void
}) {
  const { n, condition } = props
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={condition.metric} onValueChange={(metric) => props.onChange({ metric: metric as RuleMetric })}>
        <SelectTrigger aria-label={`Chỉ số ${n}`} className="w-60 font-mono">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {RULE_METRICS.map(({ metric }) => (
            <SelectItem key={metric} value={metric}>{metric}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={condition.op} onValueChange={(op) => props.onChange({ op: op as RuleCondition['op'] })}>
        <SelectTrigger aria-label={`Phép so sánh ${n}`} className="w-18">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value=">=">≥</SelectItem>
          <SelectItem value="<=">≤</SelectItem>
        </SelectContent>
      </Select>
      <Input
        aria-label={`Ngưỡng ${n}`}
        aria-invalid={props.invalid}
        inputMode="decimal"
        className="w-24 font-mono"
        value={condition.text}
        onChange={(event) => props.onChange({ text: event.target.value })}
      />
      <p className="min-w-40 flex-1 text-xs text-muted-foreground">{RULE_METRICS.find((item) => item.metric === condition.metric)?.hint}</p>
      <Button variant="ghost" size="icon-sm" aria-label={`Bỏ điều kiện ${n}`} onClick={props.onRemove}>
        ×
      </Button>
    </div>
  )
}
