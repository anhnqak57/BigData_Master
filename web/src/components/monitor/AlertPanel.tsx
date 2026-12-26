// Bảng cảnh báo hai thẻ: "Tất cả" là cảnh báo của hệ thống, "Của tôi" là cảnh báo theo quy tắc riêng (R2).
import { cn } from 'cn'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { Card, Caret, SeverityBadge, StateNote } from '@/components/parts'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useFeed } from '@/lib/feed'
import { alertDetail, alertLabel, dayTime, DIRECTION_TEXT } from '@/lib/format'
import type { Alert, RuleAlert } from '@/lib/types'

const ALERT_ROWS = 50
const ROW = 'flex items-center justify-between gap-3 border-b py-2.5 hover:bg-muted/40'
const LINK = 'text-foreground underline underline-offset-2'

function AlertRow({ alert }: { alert: Alert }) {
  return (
    <Link
      to={`/chart/${alert.symbol}?t=${alert.event_time_ms}`}
      className={ROW}
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-2">
          <span className="text-[13px] font-semibold">{alert.symbol}</span>
          <span className={cn('flex items-center gap-1.5 text-xs', DIRECTION_TEXT[alert.direction])}>
            <Caret direction={alert.direction} />
            {alertLabel(alert)}
          </span>
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">{alertDetail(alert)}</span>
      </span>
      <SeverityBadge level={alert.severity} />
    </Link>
  )
}

// Chỉ số dưới 1 (tỷ lệ, điểm, giá coin rất rẻ) cần giữ chữ số có nghĩa, không làm tròn về 0.
const metricValue = (value: number) =>
  value.toLocaleString('vi-VN', Math.abs(value) < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 2 })

function OwnRow({ alert }: { alert: RuleAlert }) {
  return (
    <Link to={`/chart/${alert.symbol}?t=${alert.event_time_ms}`} className={ROW}>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-[13px] font-semibold">{alert.rule_name}</span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {alert.symbol} · {dayTime(alert.event_time_ms)}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {Object.entries(alert.metrics)
            .map(([metric, value]) => `${metric} ${metricValue(value)}`)
            .join(' · ')}
        </span>
      </span>
    </Link>
  )
}

function AlertList({ children }: { children: ReactNode }) {
  return (
    <div className="-my-1 min-h-0 flex-1 overflow-y-auto pr-1" aria-live="polite">
      {children}
    </div>
  )
}

export function AlertPanel() {
  const { alerts, my_alerts, session, status } = useFeed()
  const { pathname, search } = useLocation()
  const unavailable =
    status.state === 'connecting' ? (
      <StateNote>Đang tải cảnh báo…</StateNote>
    ) : status.state === 'error' ? (
      <StateNote>Không tải được cảnh báo.</StateNote>
    ) : null

  return (
    <Tabs defaultValue="all" className="w-[420px] shrink-0">
      <Card
        title="Cảnh báo"
        className="flex-1"
        actions={
          <TabsList>
            <TabsTrigger value="all">Tất cả</TabsTrigger>
            <TabsTrigger value="mine">Của tôi</TabsTrigger>
          </TabsList>
        }
      >
        <TabsContent value="all" className="flex min-h-0 flex-col">
          {unavailable ??
            (alerts.length === 0 ? (
              <StateNote>Chưa có cảnh báo. Cảnh báo xuất hiện sau khi một nến 1 phút đóng và vượt ngưỡng.</StateNote>
            ) : (
              <AlertList>
                {alerts.slice(0, ALERT_ROWS).map((alert) => (
                  <AlertRow key={alert.alert_id} alert={alert} />
                ))}
              </AlertList>
            ))}
        </TabsContent>
        <TabsContent value="mine" className="flex min-h-0 flex-col">
          {!session ? (
            <StateNote>
              <Link to="/login" state={{ from: pathname + search }} className={LINK}>
                Đăng nhập để xem cảnh báo theo quy tắc của bạn
              </Link>
            </StateNote>
          ) : (
            (unavailable ??
            (my_alerts.length === 0 ? (
              <StateNote>
                Chưa có cảnh báo nào từ quy tắc của bạn.{' '}
                <Link to="/rules" className={LINK}>
                  Xem quy tắc của tôi
                </Link>
              </StateNote>
            ) : (
              <AlertList>
                {my_alerts.slice(0, ALERT_ROWS).map((alert) => (
                  <OwnRow key={alert.alert_id} alert={alert} />
                ))}
              </AlertList>
            )))
          )}
        </TabsContent>
      </Card>
    </Tabs>
  )
}
