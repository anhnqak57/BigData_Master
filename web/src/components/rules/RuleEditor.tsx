import type { ReactNode } from 'react'
import { StateNote } from '@/components/parts'
import type { RuleDraft, UserRule } from '@/lib/types'

export interface RuleEditorProps {
  rule: UserRule | null
  initial: RuleDraft
  onSaved: (rule: UserRule) => void
}

export const RuleEditor: (props: RuleEditorProps) => ReactNode = () => <StateNote>Màn này đang được dựng.</StateNote>
