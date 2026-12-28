// Bản giả lập phần Backend web: tài khoản, quy tắc và cảnh báo riêng, bản vẽ (đặc tả 4.2, 5.2, 5.3).
import type { Feed } from '../feed'
import { MAX_ENABLED_RULES, validateDraft } from '../rules'
import { FeedError, MINUTE_MS, type Bar, type RuleAlert, type RuleDraft, type Session, type UserRule } from '../types'
import { createStore, hashPassword, type Doc, type MockStorage, type StoredRule, type User } from './accountStore'
import type { MockContext } from './shared'
import { backtest, evaluateRule, scopeSymbols } from './userRules'

export type { MockStorage }

export interface AccountApi
  extends Pick<Feed, 'signUp' | 'signIn' | 'signOut' | 'changePassword' | 'getAccount' | 'getRules' | 'saveRule'
    | 'setRuleEnabled' | 'deleteRule' | 'backtestRule' | 'getChartSettings' | 'saveChartSettings'> {
  session(): Session | null
  myAlerts(): RuleAlert[]
  /** Gọi một lần cho mỗi phút vừa đóng, kể cả các phút được sinh bù lúc khởi động. */
  onMinuteClosed(bars: Bar[]): void
  /**
   * Gọi lúc khởi động, trước onMinuteClosed: đánh giá mọi phút đã đóng mà quy tắc chưa xem.
   * `barsOf` trả nến của một cặp từ `fromMs` tới nay, cũ trước mới sau.
   */
  catchUp(barsOf: (symbol: string, fromMs: number) => Bar[]): void
}

const USERNAME = /^[a-z0-9_]{3,32}$/
const MIN_PASSWORD_LENGTH = 8
const MAX_ALERTS = 500
const NO_ALERTS: RuleAlert[] = []
const MODEL_METRICS = new Set(['anomaly_score', 'up_prob_15m', 'volume_forecast', 'volume_vs_forecast', 'price_forecast_15m'])

const findUser = (doc: Doc, username: string | null) => doc.users.find((user) => user.username === username)

const publicRule = ({ since_ms: _since, last: _last, seen_ms: _seen, ...rule }: StoredRule): UserRule => structuredClone(rule)

/** Phút cũ nhất quy tắc còn phải xem: từ lúc bật hoặc sửa, bỏ phần đã đánh giá. */
const unseenMs = (rule: StoredRule) => Math.max(rule.since_ms, (rule.seen_ms ?? -1) + 1)

function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH)
    throw new FeedError('invalid_input', `Mật khẩu cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`)
}

function checkDraft(draft: RuleDraft): void {
  const error = validateDraft(draft)
  if (error) throw new FeedError('invalid_input', error)
}

function findRule(user: User, ruleId: string): StoredRule {
  const rule = user.rules.find((r) => r.rule_id === ruleId)
  if (!rule) throw new FeedError('not_found', 'Không tìm thấy quy tắc.')
  return rule
}

export function createAccountApi(
  ctx: MockContext,
  storage: MockStorage,
  /** Mốc từ đó cặp ở liên tục trong cụm hiện tại của nó, xét ngược tới `fromMs`. */
  memberSinceMs: (symbol: string, fromMs: number) => number = () => 0,
): AccountApi {
  const { load, write } = createStore(storage)
  let barsOf: Parameters<AccountApi['catchUp']>[0] | undefined

  function signedIn(doc: Doc): User {
    const user = findUser(doc, doc.session)
    if (!user) throw new FeedError('unauthenticated', 'Cần đăng nhập để dùng chức năng này.')
    return user
  }

  /** Sửa dữ liệu của người đang đăng nhập rồi lưu; lỗi ở bất kỳ bước nào thì lời gọi bị từ chối. */
  async function change<T>(edit: (user: User) => T): Promise<T> {
    const doc = load()
    const result = edit(signedIn(doc))
    write(doc)
    return result
  }

  function startSession(doc: Doc, username: string | null): void {
    doc.session = username
    write(doc)
    ctx.publish()
  }

  // Chưa có mô hình thì quy tắc cần tới nó chưa được xét: không ghi là đã xem, để lần mở sau còn chạy bù.
  // Không có cụm nào nghĩa là chưa có mô hình.
  const evaluable = (rule: StoredRule) =>
    rule.enabled &&
    (ctx.clusters().length > 0 ||
      (rule.scope.type !== 'cluster' && !rule.conditions.some(({ metric }) => MODEL_METRICS.has(metric))))

  // Phút mới nhất: không thuộc loạt đóng bù còn phút đóng sau nó.
  const isLatest = (minuteMs: number) => minuteMs + 2 * MINUTE_MS > Date.now()

  /** Đánh giá quy tắc đang bật của mọi tài khoản tới phút `seenMs`; mỗi lô nến theo thứ tự thời gian. */
  function evaluateBars(batches: Iterable<Bar[]>, seenMs: number): void {
    const doc = load()
    const users = doc.users.map((user) => ({
      user,
      fresh: [] as RuleAlert[],
      rules: user.rules
        .filter(evaluable)
        .map((rule) => ({ rule, symbols: new Set(scopeSymbols(rule.scope, ctx)), fromMs: unseenMs(rule) })),
    }))
    for (const bars of batches)
      for (const { fresh, rules } of users)
        for (const { rule, symbols, fromMs } of rules)
          for (const bar of bars) {
            if (!symbols.has(bar.symbol) || bar.window_start_ms < fromMs) continue
            // Chạy bù không được báo cho phút mà cặp chưa thuộc cụm.
            if (rule.scope.type === 'cluster' && bar.window_start_ms < memberSinceMs(bar.symbol, fromMs)) continue
            const alert = evaluateRule(rule, bar, rule.last[bar.symbol])
            if (!alert) continue
            rule.last[bar.symbol] = bar.window_start_ms
            fresh.push(alert)
          }

    // Khi đóng bù hàng loạt chỉ phút mới nhất ghi mốc đã xem, để không ghi trình duyệt hàng nghìn lần.
    const latest = isLatest(seenMs)
    let changed = false
    for (const { user, fresh, rules } of users) {
      for (const { rule } of rules) {
        if (seenMs <= (rule.seen_ms ?? -1)) continue
        rule.seen_ms = seenMs
        changed ||= latest
      }
      if (!fresh.length) continue
      // Xếp và cắt sau khi gộp: thứ tự đánh giá là theo quy tắc, không theo thời gian.
      // shortcut: chỉ giữ 500 cảnh báo mỗi tài khoản vì hạn mức localStorage; bỏ khi có Backend web.
      user.alerts = [...fresh, ...user.alerts].sort((a, b) => b.event_time_ms - a.event_time_ms).slice(0, MAX_ALERTS)
      changed = true
    }
    if (!changed) return
    try {
      write(doc)
    } catch (error) {
      // Chạy nền, không có lời gọi nào của người dùng để từ chối.
      console.error(error)
    }
  }

  /** Đánh giá mọi phút đã đóng mà quy tắc chưa xem. */
  function evaluateUnseen(source: NonNullable<typeof barsOf>): void {
    const closedMs = ctx.closedMs()
    // Chỉ sinh nến cho cặp có quy tắc đang bật còn thiếu, và chỉ từ phút thiếu cũ nhất.
    const gaps = new Map<string, number>()
    for (const rule of load().users.flatMap((user) => user.rules)) {
      const fromMs = unseenMs(rule)
      if (!evaluable(rule) || fromMs > closedMs) continue
      for (const symbol of scopeSymbols(rule.scope, ctx))
        gaps.set(symbol, Math.min(fromMs, gaps.get(symbol) ?? fromMs))
    }
    if (!gaps.size) return
    // Sinh lần lượt từng cặp để không giữ 30 ngày nến của cả 16 cặp cùng lúc.
    function* batches() {
      for (const [symbol, fromMs] of gaps) yield source(symbol, fromMs)
    }
    evaluateBars(batches(), closedMs)
  }

  return {
    async signUp(username, password) {
      if (!USERNAME.test(username))
        throw new FeedError('invalid_input', 'Tên đăng nhập dài 3 đến 32 ký tự, chỉ gồm chữ thường không dấu, số và dấu gạch dưới.')
      checkPassword(password)
      const hashed = await hashPassword(password)
      // Đọc sau khi băm: trong lúc chờ có thể đã có người lấy tên này.
      const doc = load()
      if (findUser(doc, username)) throw new FeedError('username_taken', 'Tên đăng nhập đã có người dùng.')
      doc.users.push({ username, password: hashed, created_ms: Date.now(), rules: [], alerts: [], charts: [] })
      startSession(doc, username)
      return { username }
    },

    async signIn(username, password) {
      const stored = findUser(load(), username)?.password
      // Sai tên vẫn băm để thiếu crypto.subtle luôn được báo đúng lỗi.
      const { hash } = await hashPassword(password, stored?.salt)
      if (hash !== stored?.hash) throw new FeedError('invalid_credentials', 'Sai tên đăng nhập hoặc mật khẩu.')
      startSession(load(), username)
      return { username }
    },

    async signOut() {
      startSession(load(), null)
    },

    async changePassword(current, next) {
      const { username, password } = signedIn(load())
      checkPassword(next)
      if ((await hashPassword(current, password.salt)).hash !== password.hash)
        throw new FeedError('invalid_credentials', 'Mật khẩu hiện tại không đúng.')
      const hashed = await hashPassword(next)
      await change((user) => {
        if (user.username !== username) throw new FeedError('unauthenticated', 'Phiên đăng nhập đã đổi.')
        user.password = hashed
      })
    },

    async getAccount() {
      const { username, created_ms, rules, charts } = signedIn(load())
      return {
        username,
        created_ms,
        rules_total: rules.length,
        rules_enabled: rules.filter((rule) => rule.enabled).length,
        drawings_total: charts.reduce((sum, chart) => sum + chart.drawings.length, 0),
      }
    },

    async getRules() {
      return signedIn(load()).rules.map(publicRule)
    },

    saveRule: (draft, ruleId) =>
      change((user) => {
        checkDraft(draft)
        const { name, join, conditions, scope, cooldown_minutes } = structuredClone(draft)
        const fields = { name: name.trim(), join, conditions, scope, cooldown_minutes, since_ms: Date.now() }
        if (ruleId !== undefined) return publicRule(Object.assign(findRule(user, ruleId), fields))
        const rule: StoredRule = { ...fields, rule_id: crypto.randomUUID(), enabled: false, created_ms: fields.since_ms, last: {} }
        user.rules.push(rule)
        return publicRule(rule)
      }),

    setRuleEnabled: (ruleId, enabled) =>
      change((user) => {
        const rule = findRule(user, ruleId)
        if (enabled && !rule.enabled) {
          if (user.rules.filter((r) => r.enabled).length >= MAX_ENABLED_RULES)
            throw new FeedError('rule_limit', `Chỉ được bật tối đa ${MAX_ENABLED_RULES} quy tắc. Hãy tắt bớt một quy tắc.`)
          rule.since_ms = Date.now()
        }
        rule.enabled = enabled
        return publicRule(rule)
      }),

    deleteRule: (ruleId) =>
      change((user) => {
        findRule(user, ruleId)
        user.rules = user.rules.filter((rule) => rule.rule_id !== ruleId)
      }),

    async backtestRule(draft) {
      signedIn(load())
      checkDraft(draft)
      return backtest(draft, ctx)
    },

    async getChartSettings(symbol) {
      const chart = signedIn(load()).charts.find((c) => c.symbol === symbol)
      return structuredClone({ drawings: chart?.drawings ?? [], indicators: chart?.indicators ?? null })
    },

    saveChartSettings: (symbol, { drawings, indicators }) =>
      change((user) => {
        const chart = structuredClone({ symbol, drawings, indicators })
        user.charts = [...user.charts.filter((c) => c.symbol !== symbol), chart]
      }),

    session() {
      const doc = load()
      const user = findUser(doc, doc.session)
      return user ? { username: user.username } : null
    },

    myAlerts() {
      const doc = load()
      return findUser(doc, doc.session)?.alerts ?? NO_ALERTS
    },

    onMinuteClosed(bars) {
      const minuteMs = bars[0].window_start_ms
      // Lần ghi trước lỗi thì mốc đã xem còn ở phía sau: xét riêng phút này sẽ đánh dấu luôn các phút ở giữa,
      // và lần báo của nó sẽ chặn cooldown của các phút đó.
      const behind = load().users.some((user) =>
        user.rules.some((rule) => evaluable(rule) && unseenMs(rule) <= minuteMs - MINUTE_MS))
      if (!barsOf || !behind) evaluateBars([bars], minuteMs)
      // shortcut: còn ghi lỗi thì phút nào cũng xét lại từ mốc cũ; hết khi có Backend web.
      else if (isLatest(minuteMs)) evaluateUnseen(barsOf)
    },

    catchUp(source) {
      barsOf = source
      evaluateUnseen(source)
    },
  }
}
