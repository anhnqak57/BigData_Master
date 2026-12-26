// Thanh công cụ vẽ bên trái biểu đồ (F7).
import { AlignJustify, Minus, MousePointer2, Slash, Square, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import type { DrawingTool } from '@/lib/types'

const TOOLS = [
  { tool: null, label: 'Chọn', Icon: MousePointer2 },
  { tool: 'segment', label: 'Đường xu hướng', Icon: Slash },
  { tool: 'horizontalStraightLine', label: 'Đường ngang', Icon: Minus },
  { tool: 'zone', label: 'Vùng chữ nhật', Icon: Square },
  { tool: 'fibonacciLine', label: 'Fibonacci', Icon: AlignJustify },
] as const

export function DrawingToolbar(props: {
  tool: DrawingTool | null
  disabled: boolean
  onPick: (tool: DrawingTool | null) => void
  onClear: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div role="toolbar" aria-label="Công cụ vẽ" aria-orientation="vertical" className="flex w-10 shrink-0 flex-col items-center gap-1 border-r py-2">
      {TOOLS.map(({ tool, label, Icon }) => (
        <Button
          key={label}
          variant={props.tool === tool ? 'secondary' : 'ghost'}
          size="icon-sm"
          aria-label={label}
          aria-pressed={props.tool === tool}
          title={label}
          disabled={props.disabled}
          onClick={() => props.onPick(tool)}
        >
          <Icon />
        </Button>
      ))}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Xóa mọi hình" title="Xóa mọi hình" disabled={props.disabled}>
            <Trash2 />
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Xóa mọi hình?</DialogTitle>
            <DialogDescription>Mọi hình đã vẽ trên cặp này sẽ mất.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Hủy</Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirming(false)
                props.onClear()
              }}
            >
              Xóa mọi hình
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
