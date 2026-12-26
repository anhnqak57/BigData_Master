// Bản giả lập của tài khoản, quy tắc riêng và cài đặt biểu đồ. Chưa làm.
import type { Feed } from '../feed'
import type { Bar, RuleAlert, Session } from '../types'
import type { MockContext } from './shared'

export type MockStorage = Pick<Storage, 'getItem' | 'setItem'>

export interface AccountApi
  extends Pick<Feed, 'signUp' | 'signIn' | 'signOut' | 'changePassword' | 'getAccount' | 'getRules' | 'saveRule'
    | 'setRuleEnabled' | 'deleteRule' | 'backtestRule' | 'getChartSettings' | 'saveChartSettings'> {
  session(): Session | null
  myAlerts(): RuleAlert[]
  /** Gọi một lần cho mỗi phút vừa đóng, kể cả các phút được sinh bù lúc khởi động. */
  onMinuteClosed(bars: Bar[]): void
}

const missing = () => Promise.reject(new Error('Chưa có trong nguồn giả lập.'))

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- chữ ký theo hợp đồng, bản thật dùng cả hai
export function createAccountApi(_ctx: MockContext, _storage: MockStorage): AccountApi {
  return {
    signUp: missing,
    signIn: missing,
    signOut: missing,
    changePassword: missing,
    getAccount: missing,
    getRules: missing,
    saveRule: missing,
    setRuleEnabled: missing,
    deleteRule: missing,
    backtestRule: missing,
    getChartSettings: missing,
    saveChartSettings: missing,
    session: () => null,
    myAlerts: () => [],
    onMinuteClosed: () => {},
  }
}
