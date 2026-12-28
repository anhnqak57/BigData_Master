// Phần của quy tắc người dùng (đặc tả 5.2) mà màn và nguồn giả lập dùng chung.
import { CLUSTER_VI } from './format'
import type { RuleCondition, RuleDraft, RuleMetric, RuleScope } from './types'

export const MAX_ENABLED_RULES = 10
export const MIN_COOLDOWN_MINUTES = 1
export const DEFAULT_COOLDOWN_MINUTES = 5
const MAX_NAME_LENGTH = 60

// Câu gợi ý tránh các cách đọc sai ở cột "Không được hiểu là" của đặc tả 8.2.
export const RULE_METRICS: { metric: RuleMetric; hint: string }[] = [
  { metric: 'quote_volume', hint: 'Tổng giá trị khớp lệnh của nến (USDT), mỗi lệnh gồm cả bên mua và bên bán; không phải dòng tiền vào.' },
  { metric: 'volume_z', hint: 'Khối lượng lệch mức thường bao nhiêu độ lệch chuẩn; không phải xác suất giá biến động.' },
  { metric: 'volume_ratio', hint: 'Khối lượng gấp bao nhiêu lần mức thường của 60 nến trước.' },
  { metric: 'taker_buy_ratio', hint: 'Phần giá trị mua chủ động, từ 0 đến 1; không phải tỷ lệ số người mua.' },
  { metric: 'trade_count_ratio', hint: 'Số lệnh gấp bao nhiêu lần mức thường; không phải số người tham gia.' },
  { metric: 'avg_trade_size_ratio', hint: 'Quy mô lệnh trung bình gấp bao nhiêu lần mức thường; chưa chứng minh có cá voi.' },
  { metric: 'return_pct', hint: 'Giá đóng cửa thay đổi bao nhiêu phần trăm so với nến trước.' },
  { metric: 'return_z', hint: 'Biến động giá lệch mức thường bao nhiêu độ lệch chuẩn.' },
  { metric: 'anomaly_score', hint: 'Điểm bất thường của nến do mô hình chấm, từ 0 đến 1; không phải xác suất pump & dump.' },
  { metric: 'up_prob_15m', hint: 'Mô hình ước lượng khả năng giá sau 15 phút cao hơn hiện tại, từ 0 đến 1; không phải khuyến nghị mua.' },
  { metric: 'volume_forecast', hint: 'Khối lượng của nến (USDT) do mô hình dự báo trước khi nến mở.' },
  { metric: 'volume_vs_forecast', hint: 'Khối lượng thực gấp bao nhiêu lần khối lượng dự báo.' },
  { metric: 'price_forecast_15m', hint: 'Giá đóng cửa mô hình dự báo sau 15 phút (USDT), có sai số; không phải giá mục tiêu.' },
]

export interface RuleTemplate {
  id: 'default' | 'large_buy' | 'crowd_sell'
  name: string
  description: string
  conditions: RuleCondition[]
}

const SPIKE: RuleCondition = { metric: 'volume_z', op: '>=', value: 3 }

export const RULE_TEMPLATES: RuleTemplate[] = [
  { id: 'default', name: 'Quy tắc mặc định', description: 'Khối lượng của nến cao đột biến so với mức thường.', conditions: [SPIKE] },
  {
    id: 'large_buy',
    name: 'Chỉ lệnh mua lớn',
    description: 'Đột biến khối lượng, phần lớn là mua chủ động và quy mô lệnh lớn hơn thường lệ.',
    conditions: [SPIKE, { metric: 'taker_buy_ratio', op: '>=', value: 0.7 }, { metric: 'avg_trade_size_ratio', op: '>=', value: 2 }],
  },
  {
    id: 'crowd_sell',
    name: 'Đám đông bán tháo',
    description: 'Đột biến khối lượng, số lệnh tăng mạnh và giá giảm.',
    conditions: [SPIKE, { metric: 'trade_count_ratio', op: '>=', value: 2 }, { metric: 'return_pct', op: '<=', value: -0.5 }],
  },
]

/** Bản nháp độc lập với mẫu: sửa bản nháp không đụng tới `template`. */
export function newDraft(symbols: string[], template?: RuleTemplate): RuleDraft {
  return {
    name: template?.name ?? '',
    join: 'and',
    conditions: template?.conditions.map((condition) => ({ ...condition })) ?? [],
    scope: { type: 'symbols', symbols: [...symbols] },
    cooldown_minutes: DEFAULT_COOLDOWN_MINUTES,
  }
}

export function describeConditions(rule: Pick<RuleDraft, 'join' | 'conditions'>): string {
  return rule.conditions
    .map(({ metric, op, value }) => `${metric} ${op === '>=' ? '≥' : '≤'} ${value.toLocaleString('vi-VN', { maximumFractionDigits: 20 })}`)
    .join(rule.join === 'and' ? ' VÀ ' : ' HOẶC ')
}

export function describeScope(scope: RuleScope, allSymbols: number): string {
  if (scope.type === 'cluster') return `Cụm ${CLUSTER_VI[scope.cluster]}`
  const { symbols } = scope
  if (symbols.length === allSymbols) return `Tất cả ${allSymbols} cặp`
  return symbols.length <= 3 ? symbols.join(', ') : `${symbols.length} cặp`
}

/** Nhận dấu phẩy hoặc dấu chấm thập phân; không nhận dấu ngăn nghìn. */
export function parseDecimal(text: string): number | null {
  const trimmed = text.trim()
  // "500.000" có thể là năm trăm nghìn hoặc 500, nên không đoán.
  if (!/^-?\d+([.,]\d+)?$/.test(trimmed) || /^-?[1-9]\d{0,2}\.\d{3}$/.test(trimmed)) return null
  return Number(trimmed.replace(',', '.'))
}

/** Trả về câu báo lỗi đầu tiên, hoặc null khi bản nháp dùng được. */
export function validateDraft(draft: RuleDraft): string | null {
  const name = draft.name.trim()
  if (!name || name.length > MAX_NAME_LENGTH) return `Tên quy tắc cần từ 1 đến ${MAX_NAME_LENGTH} ký tự.`
  if (!draft.conditions.length) return 'Cần ít nhất một điều kiện.'
  if (!draft.conditions.every((condition) => Number.isFinite(condition.value))) return 'Ngưỡng của mỗi điều kiện phải là một số.'
  if (draft.scope.type === 'symbols' && !draft.scope.symbols.length) return 'Chọn ít nhất một cặp.'
  if (!Number.isInteger(draft.cooldown_minutes) || draft.cooldown_minutes < MIN_COOLDOWN_MINUTES)
    return `Thời gian chờ là số phút nguyên, ít nhất ${MIN_COOLDOWN_MINUTES}.`
  return null
}
