import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import mark from '@/assets/mark.svg'
import { Card, Field } from '@/components/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { feed, useFeed } from '@/lib/feed'
import { FeedError } from '@/lib/types'

function AuthForm({ register }: { register: boolean }) {
  const { session } = useFeed()
  const state = useLocation().state as { from?: string } | null
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const title = register ? 'Tạo tài khoản' : 'Đăng nhập'

  // Gửi thành công thì snapshot có phiên, nên người vừa đăng nhập và người đã đăng nhập sẵn đi chung một đường.
  if (session) return <Navigate to={state?.from ?? '/'} replace />

  // Không dùng `action` của form: React sẽ xóa trắng các ô cả khi gửi hỏng.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password'))
    if (register && password !== form.get('again')) return setError('Mật khẩu nhập lại không khớp.')
    setError(null)
    setBusy(true)
    try {
      await (register ? feed.signUp : feed.signIn)(String(form.get('username')), password)
    } catch (cause) {
      setError(cause instanceof FeedError ? cause.message : 'Không gửi được, hãy thử lại.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="m-auto flex w-[380px] flex-col gap-6">
      <div className="flex flex-col items-center gap-2">
        <h1 className="flex items-center gap-2 text-[22px] font-semibold">
          <img src={mark} alt="" width={32} height={32} />
          Spikelens
        </h1>
        <p className="text-xs text-muted-foreground">Phát hiện đột biến khối lượng giao dịch crypto</p>
      </div>
      <Card title={title}>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="Tên đăng nhập" htmlFor="username">
            <Input id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
          </Field>
          <Field label="Mật khẩu" htmlFor="password" hint={register ? 'Tối thiểu 8 ký tự.' : undefined}>
            <Input id="password" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} required />
          </Field>
          {register && (
            <Field label="Nhập lại mật khẩu" htmlFor="again">
              <Input id="again" name="again" type="password" autoComplete="new-password" required />
            </Field>
          )}
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy}>
            {title}
          </Button>
        </form>
        <p className="text-center text-xs text-muted-foreground">
          {register ? 'Đã có tài khoản? ' : 'Chưa có tài khoản? '}
          <Link to={register ? '/login' : '/register'} state={state} className="font-medium text-foreground underline">
            {register ? 'Đăng nhập' : 'Đăng ký'}
          </Link>
        </p>
      </Card>
      <p className="text-center text-xs text-muted-foreground">
        Đăng nhập giả lập: tài khoản chỉ nằm trong trình duyệt này. Đừng dùng mật khẩu thật.
      </p>
    </div>
  )
}

// `key` để lỗi và chữ đã gõ không theo sang màn kia.
export function Login() {
  return <AuthForm key="login" register={false} />
}

export function Register() {
  return <AuthForm key="register" register />
}
