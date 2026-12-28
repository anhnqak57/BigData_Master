import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { describeConditions, RULE_TEMPLATES, type RuleTemplate } from '@/lib/rules'

const OPTIONS = [
  ...RULE_TEMPLATES.map((template) => ({
    id: template.id as string,
    name: template.name,
    conditions: describeConditions({ join: 'and', conditions: template.conditions }),
    description: template.description,
    template: template as RuleTemplate | undefined,
  })),
  {
    id: 'blank',
    name: 'Bắt đầu từ trống',
    conditions: 'Chưa có điều kiện',
    description: 'Tự ghép điều kiện từ bảng chỉ số của nến 1 phút.',
    template: undefined,
  },
]

/** Nút "Tạo quy tắc" cùng hộp thoại chọn mẫu. `onPick()` không có mẫu là bắt đầu từ trống. */
export function TemplateDialog({ onPick }: { onPick: (template?: RuleTemplate) => void }) {
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState(OPTIONS[0])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setChosen(OPTIONS[0])
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">Tạo quy tắc</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Tạo quy tắc từ mẫu</DialogTitle>
          <DialogDescription className="text-xs">Mẫu chỉ điền sẵn điều kiện, bạn vẫn sửa được trước khi lưu.</DialogDescription>
        </DialogHeader>
        <fieldset className="grid grid-cols-2 gap-3">
          <legend className="sr-only">Mẫu quy tắc</legend>
          {OPTIONS.map((option) => (
            <label
              key={option.id}
              className="flex cursor-pointer flex-col gap-1 rounded-lg border p-3 has-checked:border-ring has-checked:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <input type="radio" name="template" className="sr-only" checked={option === chosen} onChange={() => setChosen(option)} />
              <span className="text-[13px] font-medium">{option.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{option.conditions}</span>
              <span className="text-xs text-muted-foreground">{option.description}</span>
            </label>
          ))}
        </fieldset>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Hủy</Button>
          </DialogClose>
          <Button
            onClick={() => {
              setOpen(false)
              setChosen(OPTIONS[0])
              onPick(chosen.template)
            }}
          >
            Dùng mẫu này
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
