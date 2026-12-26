// Tài liệu lưu trong trình duyệt của nguồn giả lập tài khoản, và phần băm mật khẩu (đặc tả 10.2).
import { FeedError, type ChartSettings, type RuleAlert, type UserRule } from '../types'

export type MockStorage = Pick<Storage, 'getItem' | 'setItem'>

const KEY = 'spikelens.mock.v1'
// Mức khuyến nghị của OWASP cho PBKDF2-SHA-256.
const ITERATIONS = 600_000

export interface StoredRule extends UserRule {
  /** Lần bật hoặc sửa gần nhất; nến mở trước mốc này không được tính. */
  since_ms: number
  /** Phút báo gần nhất theo cặp: tính cooldown và không báo lại khi chạy bù. */
  last: Record<string, number>
  /** Phút đóng gần nhất đã đánh giá; các phút sau mốc này là phần cần chạy bù. */
  seen_ms?: number
}

export interface Password {
  salt: string
  hash: string
}

export interface User {
  username: string
  password: Password
  created_ms: number
  rules: StoredRule[]
  /** Mới nhất đứng đầu. */
  alerts: RuleAlert[]
  charts: (ChartSettings & { symbol: string })[]
}

/** `users` là mảng vì `__proto__` cũng là tên đăng nhập hợp lệ. */
export interface Doc {
  session: string | null
  users: User[]
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isListOf = (value: unknown, valid: (item: Record<string, unknown>) => boolean) =>
  Array.isArray(value) && value.every((item) => isObject(item) && valid(item))

/** Chỉ kiểm các trường mà thiếu thì nguồn giả lập hoặc màn sẽ ném lỗi. */
const isUser = (user: unknown): user is User =>
  isObject(user) &&
  typeof user.username === 'string' &&
  isObject(user.password) &&
  typeof user.password.salt === 'string' &&
  typeof user.password.hash === 'string' &&
  isListOf(user.rules, (rule) =>
    isObject(rule.last) && isListOf(rule.conditions, () => true) &&
    isObject(rule.scope) && (rule.scope.type === 'cluster' || Array.isArray(rule.scope.symbols))) &&
  isListOf(user.alerts, (alert) => isObject(alert.metrics)) &&
  isListOf(user.charts, (chart) => Array.isArray(chart.drawings))

const isNumber = (value: unknown) => typeof value === 'number'
const isCondition = ({ metric, op, value }: Record<string, unknown>) =>
  typeof metric === 'string' && typeof op === 'string' && isNumber(value)
const isDrawing = (drawing: unknown) =>
  isObject(drawing) && typeof drawing.tool === 'string' &&
  isListOf(drawing.points, (point) => isNumber(point.timestamp) && isNumber(point.value))
const isIndicator = (value: unknown) =>
  isObject(value) && typeof value.on === 'boolean' && Array.isArray(value.params) && value.params.every(isNumber)

/** Bỏ riêng từng mục hỏng bên trong một tài khoản đọc được, để nó không tới màn. */
const withoutDamaged = (user: User): User => ({
  ...user,
  rules: user.rules.filter((rule) => isListOf(rule.conditions, isCondition)),
  alerts: user.alerts.filter((alert) => Object.values(alert.metrics).every(isNumber)),
  charts: user.charts.map((chart) => ({
    ...chart,
    drawings: chart.drawings.filter(isDrawing),
    indicators: isObject(chart.indicators)
      ? Object.fromEntries(Object.entries(chart.indicators).filter(([, value]) => isIndicator(value)))
      : null,
  })),
})

export function createStore(storage: MockStorage) {
  let cache: { raw: string | null; doc: Doc } | undefined

  /** Đọc lại khi nội dung đổi (ví dụ tab khác ghi), để không ghi đè bằng bản cũ. */
  function load(): Doc {
    let raw: string | null = null
    let doc: Doc = { session: null, users: [] }
    try {
      raw = storage.getItem(KEY)
      if (cache && cache.raw === raw) return cache.doc
      const parsed = JSON.parse(raw ?? 'null') as Doc | null
      // Tài khoản sai dạng bị bỏ qua, các tài khoản lành vẫn dùng được.
      if (Array.isArray(parsed?.users)) doc = { session: parsed.session, users: parsed.users.filter(isUser).map(withoutDamaged) }
    } catch {
      // Nội dung không đọc được thì coi như chưa có tài khoản.
    }
    cache = { raw, doc }
    return doc
  }

  /** `doc` phải lấy từ `load()` và vừa được sửa tại chỗ. */
  function write(doc: Doc): void {
    const raw = JSON.stringify(doc)
    try {
      storage.setItem(KEY, raw)
    } catch {
      // Bỏ bản đã sửa trong bộ nhớ để màn không thấy thứ chưa được lưu.
      cache = undefined
      throw new Error('Không lưu được vào trình duyệt, có thể bộ nhớ đã đầy.')
    }
    cache = { raw, doc }
  }

  return { load, write }
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/** Không truyền `salt` thì sinh salt mới. */
export async function hashPassword(password: string, salt?: string): Promise<Password> {
  if (!globalThis.crypto?.subtle)
    throw new FeedError('invalid_input', 'Trình duyệt không cho mã hóa trên địa chỉ này. Hãy mở ứng dụng bằng localhost hoặc HTTPS.')
  salt ??= toHex(crypto.getRandomValues(new Uint8Array(16)))
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: ITERATIONS },
    key,
    256,
  )
  return { salt, hash: toHex(new Uint8Array(bits)) }
}
