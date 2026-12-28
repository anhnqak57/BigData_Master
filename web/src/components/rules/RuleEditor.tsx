import { useState } from 'react'
import { Card, Field } from '@/components/parts'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { feed } from '@/lib/feed'
import { CLUSTER_VI } from '@/lib/format'
import { parseDecimal, validateDraft } from '@/lib/rules'
import { FeedError, type ClusterId, type RuleDraft, type RuleMetric, type RuleScope, type UserRule } from '@/lib/types'
import { BacktestPanel, type Trial } from './BacktestPanel'
import { ConditionRow, type ConditionForm } from './ConditionRow'

const MODEL_METRICS: RuleMetric[] = ['anomaly_score', 'up_prob_15m', 'volume_forecast', 'volume_vs_forecast', 'price_forecast_15m']

export interface RuleEditorProps {
  rule: UserRule | null
  initial: RuleDraft
  onSaved: (rule: UserRule) => void
}

/** Chỉ đọc `initial` lúc gắn vào: nơi gọi đổi `key` khi chọn quy tắc hoặc mẫu khác. */
export function RuleEditor({ rule, initial, onSaved }: RuleEditorProps) {
  const [name, setName] = useState(initial.name)
  const [join, setJoin] = useState(initial.join)
  const [conditions, setConditions] = useState<ConditionForm[]>(() =>
    initial.conditions.map(({ metric, op, value }, key) => ({ key, metric, op, text: value.toLocaleString('vi-VN', { maximumFractionDigits: 20, useGrouping: false }) })),
  )
  const [scopeType, setScopeType] = useState(initial.scope.type)
  const [symbols, setSymbols] = useState(initial.scope.type === 'symbols' ? initial.scope.symbols : [])
  const [cluster, setCluster] = useState<ClusterId>(initial.scope.type === 'cluster' ? initial.scope.cluster : 'stable')
  const [cooldown, setCooldown] = useState(String(initial.cooldown_minutes))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [trial, setTrial] = useState<Trial | null>(null)

  const scope: RuleScope = scopeType === 'symbols' ? { type: 'symbols', symbols } : { type: 'cluster', cluster }
  const draft: RuleDraft = {
    name,
    join,
    conditions: conditions.map(({ metric, op, text }) => ({ metric, op, value: parseDecimal(text) ?? NaN })),
    scope,
    cooldown_minutes: Number(cooldown),
  }
  const input = JSON.stringify(draft)

  const update = (key: number, patch: Partial<ConditionForm>) =>
    setConditions((list) => list.map((item) => (item.key === key ? { ...item, ...patch } : item)))

  /** Hiện lỗi đầu tiên và trả về false khi form chưa gửi được. */
  const check = () => {
    const message = validateDraft(draft)
    setError(message)
    return message === null
  }

  const save = async () => {
    if (!check()) return
    setSaving(true)
    try {
      onSaved(await feed.saveRule(draft, rule?.rule_id))
    } catch (failure) {
      setError(failure instanceof FeedError ? failure.message : 'Không lưu được quy tắc. Hãy thử lại.')
    } finally {
      setSaving(false)
    }
  }

  const run = async () => {
    if (!check()) return
    setTrial({ status: 'loading' })
    try {
      const result = await feed.backtestRule(draft)
      const usesModel = draft.scope.type === 'cluster' || draft.conditions.some(({ metric }) => MODEL_METRICS.includes(metric))
      const noModel = usesModel && !result.alerts && (await feed.getModels()).length === 0
      setTrial({ status: 'done', result, input, noModel })
    } catch {
      setTrial({ status: 'error' })
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card
        title={rule ? `Sửa quy tắc · ${rule.name}` : 'Quy tắc mới'}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" disabled={trial?.status === 'loading'} onClick={run}>Chạy thử 30 ngày</Button>
            <Button disabled={saving} onClick={save}>Lưu quy tắc</Button>
          </div>
        }
      >
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <Field label="Tên quy tắc" htmlFor="rule-name">
          <Input id="rule-name" className="max-w-90" value={name} onChange={(event) => setName(event.target.value)} />
        </Field>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-xs font-medium">Điều kiện (xét trên từng nến 1 phút đã chốt)</legend>
          {conditions.map((condition, index) => (
            <ConditionRow
              key={condition.key}
              n={index + 1}
              condition={condition}
              invalid={parseDecimal(condition.text) === null && (condition.text !== '' || error !== null)}
              onChange={(patch) => update(condition.key, patch)}
              onRemove={() => setConditions((list) => list.filter((item) => item.key !== condition.key))}
            />
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="link"
              className="px-0"
              onClick={() =>
                setConditions((list) => [
                  ...list,
                  { key: Math.max(-1, ...list.map((item) => item.key)) + 1, metric: 'volume_z', op: '>=', text: '' },
                ])
              }
            >
              Thêm điều kiện
            </Button>
            <Select value={join} onValueChange={(value) => setJoin(value as RuleDraft['join'])}>
              <SelectTrigger aria-label="Nối điều kiện" className="w-24">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="and">VÀ</SelectItem>
                <SelectItem value="or">HOẶC</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </fieldset>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium">Áp dụng cho</span>
          <Select value={scopeType} onValueChange={(value) => setScopeType(value as RuleScope['type'])}>
            <SelectTrigger aria-label="Áp dụng cho" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="symbols">Danh sách cặp</SelectItem>
              <SelectItem value="cluster">Cụm coin</SelectItem>
            </SelectContent>
          </Select>
          {scopeType === 'symbols' ? (
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {feed.symbols().map(({ symbol }) => (
                <label key={symbol} className="flex items-center gap-1.5 font-mono text-xs">
                  <Checkbox
                    checked={symbols.includes(symbol)}
                    onCheckedChange={(checked) =>
                      setSymbols((list) => (checked === true ? [...list, symbol] : list.filter((item) => item !== symbol)))
                    }
                  />
                  {symbol}
                </label>
              ))}
            </div>
          ) : (
            <Select value={cluster} onValueChange={(value) => setCluster(value as ClusterId)}>
              <SelectTrigger aria-label="Cụm coin" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(CLUSTER_VI).map(([id, label]) => (
                  <SelectItem key={id} value={id}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        <Field label="Thời gian chờ (phút)" htmlFor="rule-cooldown">
          <Input
            id="rule-cooldown"
            inputMode="numeric"
            className="w-24 font-mono"
            value={cooldown}
            onChange={(event) => setCooldown(event.target.value)}
          />
        </Field>
      </Card>

      {trial && <BacktestPanel trial={trial} stale={trial.status === 'done' && trial.input !== input} onRetry={run} />}
    </div>
  )
}
