// W-CHT-02 Chọn chỉ báo: bật, tắt và đổi tham số các chỉ báo trên biểu đồ.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { INDICATORS, defaultIndicatorConfig, parseParams, type IndicatorConfig } from './indicators'

const GROUPS = [
  { key: 'main', title: 'Trên biểu đồ giá' },
  { key: 'sub', title: 'Khung phụ' },
] as const

type Draft = Record<string, { on: boolean; text: string }>

function toDraft(config: IndicatorConfig): Draft {
  return Object.fromEntries(
    Object.entries(config).map(([name, { on, params }]) => [name, { on, text: params.join(', ') }]),
  )
}

function IndicatorForm(props: { value: IndicatorConfig; persisted: boolean; onApply: (config: IndicatorConfig) => void }) {
  const [draft, setDraft] = useState(() => toDraft(props.value))
  const [query, setQuery] = useState('')

  const parsed = INDICATORS.map((def) => ({ def, params: parseParams(draft[def.name].text, def.params.length) }))
  // Tham số sai chỉ chặn khi chỉ báo đó đang bật; chỉ báo tắt giữ tham số mặc định.
  const invalid = parsed.some(({ def, params }) => draft[def.name].on && params === null)
  const enabled = INDICATORS.filter((def) => draft[def.name].on).length
  const visible = INDICATORS.filter((def) => def.label.toLowerCase().includes(query.trim().toLowerCase()))
  const patch = (name: string, change: Partial<Draft[string]>) =>
    setDraft((current) => ({ ...current, [name]: { ...current[name], ...change } }))

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (invalid) return
        props.onApply(
          Object.fromEntries(parsed.map(({ def, params }) => [def.name, { on: draft[def.name].on, params: params ?? def.params }])),
        )
      }}
    >
      <Input
        type="search"
        placeholder="Tìm chỉ báo"
        aria-label="Tìm chỉ báo"
        className="text-[13px]"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {visible.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">Không có chỉ báo nào khớp.</p>}
      {GROUPS.map((group) => {
        const rows = visible.filter((def) => def.group === group.key)
        if (rows.length === 0) return null
        return (
          <fieldset key={group.key} className="flex flex-col gap-1">
            <legend className="pb-1 text-[11px] text-muted-foreground">{group.title}</legend>
            {rows.map((def) => {
              const id = `indicator-${def.name}`
              const bad = draft[def.name].on && parseParams(draft[def.name].text, def.params.length) === null
              return (
                <div key={def.name} className="flex h-9 items-center gap-3">
                  <Checkbox id={id} checked={draft[def.name].on} onCheckedChange={(on) => patch(def.name, { on: on === true })} />
                  <label htmlFor={id} className="flex-1 text-[13px]">
                    {def.label}
                  </label>
                  {def.params.length > 0 ? (
                    <Input
                      aria-label={`Tham số ${def.label}`}
                      aria-invalid={bad}
                      title={`${def.params.length} số dương, cách nhau bằng dấu phẩy`}
                      className="h-7 w-28 text-right font-mono text-xs"
                      value={draft[def.name].text}
                      onChange={(event) => patch(def.name, { text: event.target.value })}
                    />
                  ) : (
                    <span className="font-mono text-xs text-muted-foreground">{def.note}</span>
                  )}
                </div>
              )
            })}
          </fieldset>
        )
      })}
      <DialogFooter className="items-center sm:justify-between">
        <p className="text-xs text-muted-foreground" role="status">
          {invalid ? 'Tham số chưa hợp lệ.' : `${enabled} chỉ báo đang bật · ${props.persisted ? 'lưu theo tài khoản' : 'mất khi tải lại trang'}`}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={() => setDraft(toDraft(defaultIndicatorConfig()))}>
            Đặt lại
          </Button>
          <Button type="submit" disabled={invalid}>
            Áp dụng
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}

export function IndicatorDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: IndicatorConfig
  /** Cấu hình có được lưu theo tài khoản không. */
  persisted: boolean
  onApply: (config: IndicatorConfig) => void
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Chỉ báo</DialogTitle>
          <DialogDescription className="text-xs">Chọn chỉ báo hiện trên biểu đồ và tham số của từng chỉ báo.</DialogDescription>
        </DialogHeader>
        {/* Form chỉ tồn tại khi hộp thoại mở, nên mỗi lần mở lại bắt đầu từ cấu hình đang áp dụng. */}
        <IndicatorForm
          value={props.value}
          persisted={props.persisted}
          onApply={(config) => {
            props.onApply(config)
            props.onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
