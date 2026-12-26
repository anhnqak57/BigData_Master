// Bản giả lập của phần Batch: lịch sử và thống kê đột biến. Chưa làm.
import type { Feed } from '../feed'
import type { MockContext } from './shared'

export type HistoryApi = Pick<Feed, 'getSpikeStats' | 'getSpikeEvents' | 'getSimilarSpikes' | 'getVolumeBaseline'>

const missing = () => Promise.reject(new Error('Chưa có trong nguồn giả lập.'))

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- chữ ký theo hợp đồng, bản thật dùng ctx
export function createHistoryApi(_ctx: MockContext): HistoryApi {
  return { getSpikeStats: missing, getSpikeEvents: missing, getSimilarSpikes: missing, getVolumeBaseline: missing }
}
