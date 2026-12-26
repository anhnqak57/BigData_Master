// Bản giả lập phần Backend web làm: đánh giá quy tắc người dùng trên nến đã đóng và chạy thử (đặc tả 5.2).
import { MINUTE_MS, type BacktestResult, type Bar, type Horizon, type RuleAlert, type RuleDraft, type RuleScope, type UserRule } from '../types'
import { distribution, forwardReturns, type MockContext } from './shared'

const HORIZONS: Horizon[] = [5, 15, 60]

export function matches(rule: Pick<RuleDraft, 'join' | 'conditions'>, bar: Bar): boolean {
  if (!bar.closed || !rule.conditions.length) return false
  const holds = ({ metric, op, value }: RuleDraft['conditions'][number]) => {
    const actual = bar[metric]
    return actual !== null && (op === '>=' ? actual >= value : actual <= value)
  }
  return rule.join === 'and' ? rule.conditions.every(holds) : rule.conditions.some(holds)
}

export function scopeSymbols(scope: RuleScope, ctx: MockContext): string[] {
  if (scope.type === 'symbols') return scope.symbols
  return ctx.clusters().flatMap((c) => (c.cluster === scope.cluster ? [c.symbol] : []))
}

// Cooldown tính theo thời điểm sự kiện (đặc tả 5.4); nến cũ hơn hoặc trùng lần báo trước cũng bị chặn.
function cooling(rule: RuleDraft, bar: Bar, lastEventMs: number | undefined): boolean {
  return lastEventMs !== undefined && bar.window_start_ms - lastEventMs < rule.cooldown_minutes * MINUTE_MS
}

export function evaluateRule(rule: UserRule, bar: Bar, lastEventMs: number | undefined): RuleAlert | null {
  if (cooling(rule, bar, lastEventMs) || !matches(rule, bar)) return null
  const metrics: RuleAlert['metrics'] = {}
  for (const { metric } of rule.conditions) {
    const value = bar[metric]
    if (value !== null) metrics[metric] = value
  }
  return {
    alert_id: `RULE|${rule.rule_id}|${bar.symbol}|${bar.window_start_ms}`,
    rule_id: rule.rule_id,
    rule_name: rule.name,
    symbol: bar.symbol,
    event_time_ms: bar.window_start_ms,
    metrics,
  }
}

export async function backtest(draft: RuleDraft, ctx: MockContext): Promise<BacktestResult> {
  const from_ms = ctx.archiveStartMs
  const to_ms = ctx.closedMs() + MINUTE_MS
  const returns: Record<Horizon, (number | null)[]> = { 5: [], 15: [], 60: [] }
  let alerts = 0
  for (const symbol of scopeSymbols(draft.scope, ctx)) {
    // Nhường vòng lặp sự kiện giữa các cặp: sinh lại 30 ngày nến của một cặp tốn thời gian.
    await new Promise((resolve) => setTimeout(resolve))
    const bars = ctx.archive(symbol).concat(ctx.live(symbol))
    let lastEventMs: number | undefined
    bars.forEach((bar, index) => {
      // Nến đóng thêm trong lúc đang chạy nằm ngoài khoảng đã công bố.
      if (bar.window_start_ms >= to_ms || cooling(draft, bar, lastEventMs) || !matches(draft, bar)) return
      lastEventMs = bar.window_start_ms
      alerts++
      const after = forwardReturns(bars, index)
      for (const horizon of HORIZONS) returns[horizon].push(after[horizon])
    })
  }
  return { from_ms, to_ms, alerts, returns: HORIZONS.map((horizon) => distribution(horizon, returns[horizon])) }
}
