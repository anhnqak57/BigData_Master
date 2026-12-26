// @vitest-environment jsdom
// QA2-7: chưa có mô hình thì chạy thử không được nói là quy tắc không khớp lần nào.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelId, ModelInfo, RuleDraft, RuleMetric } from '@/lib/types'
import { T0 } from '@/test/bars'
import { feed, resetFeed } from '@/test/fakeFeed'
import { RuleEditor } from './RuleEditor'

vi.mock('@/lib/feed', () => import('@/test/fakeFeed'))

const NO_ALERTS = 'Không có lần báo nào trong 30 ngày'
const MODEL_IDS: ModelId[] = ['m1_anomaly', 'm2_up_15m', 'm3_clusters', 'm4a_volume', 'm4b_price']
const models: ModelInfo[] = MODEL_IDS.map((id) => ({ id, version: 'v1', trained_at_ms: T0, metrics: {}, baseline_rmse: null }))

const draft = (metric: RuleMetric, value: number): RuleDraft => ({
  name: 'Theo mô hình',
  join: 'and',
  conditions: [{ metric, op: '>=', value }],
  scope: { type: 'symbols', symbols: ['BTCUSDT'] },
  cooldown_minutes: 5,
})

async function trial(initial: RuleDraft) {
  render(<RuleEditor rule={null} initial={initial} onSaved={() => {}} />)
  const run = screen.getByRole<HTMLButtonElement>('button', { name: 'Chạy thử 30 ngày' })
  await userEvent.setup().click(run)
  await waitFor(() => expect(run.disabled).toBe(false))
}

const text = () => document.body.textContent ?? ''

beforeEach(() => {
  resetFeed()
})

describe('chạy thử quy tắc dùng chỉ số mô hình', () => {
  it('chưa có mô hình: nói "chưa có mô hình"', async () => {
    await trial(draft('anomaly_score', 0.1))
    await waitFor(() => expect(text()).toMatch(/chưa có mô hình/i))
    expect(text()).not.toContain(NO_ALERTS)
  })

  it('có mô hình mà không khớp lần nào: vẫn nói không có lần báo', async () => {
    feed.getModels.mockResolvedValue(models)
    await trial(draft('anomaly_score', 0.99))
    await waitFor(() => expect(text()).toContain(NO_ALERTS))
  })
})
