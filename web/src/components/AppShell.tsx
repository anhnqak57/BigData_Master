import { cn } from 'cn'
import { NavLink, Outlet } from 'react-router'
import mark from '@/assets/mark.svg'
import { IS_MOCK, useFeed } from '@/lib/feed'
import { timeSeconds } from '@/lib/format'

const NAV = [
  { to: '/', label: 'Giám sát' },
  { to: '/chart', label: 'Biểu đồ' },
  IS_MOCK ? { to: '/rules', label: 'Quy tắc' } : { to: '/analytics', label: 'Phân tích' },
  { to: '/history', label: 'Lịch sử' },
  { to: '/models', label: 'Mô hình' },
]

function LiveStatus() {
  const { status } = useFeed()
  const view = {
    connecting: { dot: 'bg-muted-foreground', text: 'Đang kết nối' },
    live: { dot: 'bg-up', text: 'Trực tiếp' },
    offline: { dot: 'bg-warning', text: 'Mất kết nối' },
    error: { dot: 'bg-down', text: 'Lỗi nguồn dữ liệu' },
  }[status.state]
  return (
    <div role="status" className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
      <span className={cn('size-2 rounded-full', view.dot)} />
      {view.text}
    </div>
  )
}

export function AppShell() {
  const { status, session, closed_ms } = useFeed()
  return (
    <div className="flex h-dvh min-w-[1280px] flex-col">
      <header className="flex h-12 shrink-0 items-center gap-6 border-b bg-background px-5">
        <NavLink to="/" className="flex shrink-0 items-center gap-2">
          <img src={mark} alt="" width={20} height={20} />
          <span className="text-[15px] font-semibold">Spikelens</span>
        </NavLink>
        <nav className="flex flex-1 items-center gap-1">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex h-7 items-center rounded-md px-2.5 text-[13px] font-medium',
                  isActive ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
                )
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        {IS_MOCK && (
          <span className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">Dữ liệu giả lập</span>
        )}
        <LiveStatus />
        <NavLink
          to={session ? '/account' : '/login'}
          className="shrink-0 text-[13px] font-medium text-muted-foreground hover:text-foreground"
        >
          {session ? session.username : 'Đăng nhập'}
        </NavLink>
      </header>
      {status.state === 'offline' && (
        <p className="shrink-0 border-b bg-severity-medium-bg px-5 py-1.5 text-xs text-severity-medium">
          Mất kết nối trực tiếp{status.last_event_ms ? `, dữ liệu dừng lúc ${timeSeconds(status.last_event_ms)}` : ''}.
        </p>
      )}
      <main className="flex min-h-0 flex-1 flex-col gap-4 p-5">
        {IS_MOCK || closed_ms ? <Outlet /> : (
          <p role="status" className="m-auto text-muted-foreground">
            {status.state === 'error' ? 'Chưa kết nối được máy chủ. Đang thử lại…' : 'Đang kết nối…'}
          </p>
        )}
      </main>
    </div>
  )
}
