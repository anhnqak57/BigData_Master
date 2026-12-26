import { useState, type FormEvent } from 'react'
import { Card, Field, KeyValueRow, StateNote } from '@/components/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { feed } from '@/lib/feed'
import { day, num } from '@/lib/format'
import { FeedError } from '@/lib/types'
import { useAsync } from '@/lib/useAsync'

const message = (cause: unknown) => (cause instanceof FeedError ? cause.message : 'Không gửi được, hãy thử lại.')

function Profile() {
  const { data, error, reload } = useAsync(() => feed.getAccount(), [])
  return (
    <Card title="Hồ sơ">
      {data ? (
        <div>
          <KeyValueRow label="Tên đăng nhập" value={data.username} divider={false} />
          <KeyValueRow label="Ngày tạo" value={day(data.created_ms)} />
          <KeyValueRow label="Quy tắc" value={`${num(data.rules_total)} (${num(data.rules_enabled)} đang bật)`} />
          <KeyValueRow label="Bản vẽ" value={num(data.drawings_total)} />
        </div>
      ) : error ? (
        <StateNote onRetry={reload}>Không tải được tài khoản.</StateNote>
      ) : (
        <StateNote>Đang tải…</StateNote>
      )}
    </Card>
  )
}

const PASSWORD_FIELDS = [
  { name: 'current', label: 'Mật khẩu hiện tại', autoComplete: 'current-password' },
  { name: 'next', label: 'Mật khẩu mới', autoComplete: 'new-password' },
  { name: 'again', label: 'Nhập lại mật khẩu mới', autoComplete: 'new-password' },
]

function PasswordForm() {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const element = event.currentTarget
    const form = new FormData(element)
    const next = String(form.get('next'))
    if (next !== form.get('again')) return setResult({ ok: false, text: 'Mật khẩu mới nhập lại không khớp.' })
    setResult(null)
    setBusy(true)
    try {
      await feed.changePassword(String(form.get('current')), next)
      element.reset()
      setResult({ ok: true, text: 'Đã đổi mật khẩu.' })
    } catch (cause) {
      setResult({ ok: false, text: message(cause) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Đổi mật khẩu">
      <form onSubmit={submit} className="flex flex-col items-start gap-3">
        {PASSWORD_FIELDS.map((field) => (
          <div key={field.name} className="self-stretch">
            <Field label={field.label} htmlFor={field.name}>
              <Input id={field.name} name={field.name} type="password" autoComplete={field.autoComplete} required />
            </Field>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">Mật khẩu tối thiểu 8 ký tự.</p>
        {result && (
          <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-xs text-up' : 'text-xs text-destructive'}>
            {result.text}
          </p>
        )}
        <Button type="submit" variant="secondary" disabled={busy}>
          Đổi mật khẩu
        </Button>
      </form>
    </Card>
  )
}

function SessionCard() {
  const [error, setError] = useState<string | null>(null)
  return (
    <Card title="Phiên đăng nhập" className="items-start self-start">
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <Button variant="secondary" onClick={() => feed.signOut().catch((cause) => setError(message(cause)))}>
        Đăng xuất
      </Button>
    </Card>
  )
}

export function Account() {
  return (
    <div className="flex min-h-0 flex-col gap-4 overflow-auto">
      <div>
        <h1 className="text-[15px] font-semibold">Tài khoản</h1>
        <p className="text-xs text-muted-foreground">Quy tắc và bản vẽ trên biểu đồ được lưu theo tài khoản này</p>
      </div>
      <div className="grid grid-cols-[440px_1fr] gap-4">
        <div className="flex flex-col gap-4">
          <Profile />
          <PasswordForm />
        </div>
        <SessionCard />
      </div>
    </div>
  )
}
