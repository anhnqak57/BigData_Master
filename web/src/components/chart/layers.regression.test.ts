// @vitest-environment jsdom
// QA2-8: nến chưa có dự báo khối lượng không được hiện "n/a".
import type { IndicatorTemplate, KLineData } from 'klinecharts'
import { describe, expect, test, vi } from 'vitest'
import { makeBar, type TestBar } from '@/test/bars'
import './layers'

const registered = vi.hoisted(() => [] as unknown[])
vi.mock('klinecharts', async (importOriginal) => {
  const real = await importOriginal<typeof import('klinecharts')>()
  return {
    ...real,
    registerIndicator: (template: IndicatorTemplate) => {
      registered.push(template)
      real.registerIndicator(template)
    },
  }
})

/**
 * Chữ của chú giải khi trỏ vào một nến, dựng lại theo cách KLineCharts 10 làm (không cần canvas):
 * mỗi đường có tên in giá trị trong `result`, thiếu thì in "n/a"; `createTooltipDataSource` được thay chúng.
 */
async function tooltip(bar: TestBar): Promise<string> {
  const template = (registered as IndicatorTemplate[]).find((item) => item.name === 'VOLF')!
  const data = { ...bar, timestamp: bar.window_start_ms, volume: bar.quote_volume } as unknown as KLineData
  const indicator = { ...template, visible: true, calcParams: [], result: [] as Record<string, unknown>[] }
  indicator.result = (await template.calc([data], indicator as never)) as Record<string, unknown>[]
  const custom = template.createTooltipDataSource?.({
    chart: { getDataList: () => [data] },
    indicator,
    crosshair: { dataIndex: 0, realDataIndex: 0, kLineData: data },
  } as never)
  const legends =
    custom?.legends ??
    (template.figures ?? [])
      .filter((figure) => typeof figure.title === 'string')
      .map((figure) => ({ title: figure.title, value: indicator.result[0]?.[figure.key] ?? 'n/a' }))
  const shown = (part: unknown) => String(typeof part === 'object' && part !== null ? (part as { text: unknown }).text : part)
  return [custom?.name ?? template.shortName, ...legends.map((l) => shown(l.title) + shown(l.value))].join(' ')
}

describe('chú giải dải khối lượng dự kiến', () => {
  test('nến chưa có dự báo: không có "n/a"', async () => {
    expect(await tooltip(makeBar())).not.toMatch(/n\/a|undefined|null|NaN/)
  })

  test('nến có dự báo: hiện đủ ba giá trị', async () => {
    const text = await tooltip(makeBar({ volume_forecast_low: 111, volume_forecast: 222, volume_forecast_high: 333 }))
    for (const value of ['111', '222', '333']) expect(text).toContain(value)
  })
})
