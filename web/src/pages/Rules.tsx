// W-RUL-01, W-RUL-02 Quy tắc của tôi và quy tắc mẫu.
import { useState } from 'react'
import { Card, StateNote } from '@/components/parts'
import { RuleEditor } from '@/components/rules/RuleEditor'
import { RuleList } from '@/components/rules/RuleList'
import { TemplateDialog } from '@/components/rules/TemplateDialog'
import { feed } from '@/lib/feed'
import { newDraft, type RuleTemplate } from '@/lib/rules'
import type { RuleDraft, UserRule } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

interface Editing {
  key: number
  rule: UserRule | null
  initial: RuleDraft
}

const draftOf = ({ name, join, conditions, scope, cooldown_minutes }: UserRule): RuleDraft => ({
  name,
  join,
  conditions,
  scope,
  cooldown_minutes,
})

export function Rules() {
  const { data: rules, error, reload } = useAsync(() => feed.getRules(), [])
  const [editing, setEditing] = useState<Editing | null>(null)

  const open = (rule: UserRule | null, initial: RuleDraft) =>
    setEditing((current) => ({ key: (current?.key ?? 0) + 1, rule, initial }))
  const create = (template?: RuleTemplate) =>
    open(null, newDraft(feed.symbols().map(({ symbol }) => symbol), template))

  function saved(key: number, rule: UserRule) {
    reload()
    setEditing((current) => {
      // Lưu chạy bất đồng bộ: người dùng đã mở form khác thì không kéo họ về.
      if (current?.key !== key) return current
      // Quy tắc mới phải dựng lại form; quy tắc đang sửa thì giữ để không mất kết quả chạy thử.
      return { key: current.rule ? key : key + 1, rule, initial: draftOf(rule) }
    })
  }

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[400px_1fr] gap-4">
      <Card title="Quy tắc của tôi" actions={<TemplateDialog onPick={create} />}>
        {rules && !error ? (
          <RuleList
            rules={rules}
            selectedId={editing?.rule?.rule_id}
            onSelect={(rule) => open(rule, draftOf(rule))}
            onChanged={reload}
            onDeleted={(ruleId) => {
              setEditing((current) => (current?.rule?.rule_id === ruleId ? null : current))
              reload()
            }}
          />
        ) : error ? (
          <StateNote onRetry={reload}>Không tải được quy tắc.</StateNote>
        ) : (
          <StateNote>Đang tải…</StateNote>
        )}
      </Card>
      <div className="flex min-h-0 flex-col gap-4 overflow-auto">
        {editing ? (
          <RuleEditor key={editing.key} rule={editing.rule} initial={editing.initial} onSaved={(rule) => saved(editing.key, rule)} />
        ) : (
          <StateNote>Chọn một quy tắc hoặc tạo quy tắc mới.</StateNote>
        )}
      </div>
    </div>
  )
}
