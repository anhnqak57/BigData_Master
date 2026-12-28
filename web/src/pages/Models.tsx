// W-MDL-01 Mô hình: các mô hình đang chạy tốt tới đâu?
import { ClusterTable } from '@/components/models/ClusterTable'
import { ModelPanel, type ModelSpec } from '@/components/models/ModelPanel'
import { feed, useFeed } from '@/lib/feed'
import { useAsync } from '@/lib/useAsync'

// Sai số hiện 3 chữ số: hai số sát nhau không được trông như bằng nhau.
const MODELS: ModelSpec[] = [
  {
    id: 'm1_anomaly',
    title: 'M1 · Phát hiện bất thường',
    summary: 'Chấm điểm bất thường cho từng nến 1 phút.',
    metrics: [{ key: 'auc', label: 'AUC', digits: 2 }],
  },
  {
    id: 'm2_up_15m',
    title: 'M2 · Giá tăng hay giảm sau 15 phút',
    summary: 'Ước lượng xác suất giá đóng cửa sau 15 phút cao hơn hiện tại.',
    metrics: [
      { key: 'auc', label: 'AUC', digits: 2 },
      { key: 'accuracy', label: 'Độ chính xác', digits: 1, percent: true },
    ],
  },
  {
    id: 'm3_clusters',
    title: 'M3 · Phân cụm coin theo biến động',
    summary: 'Chia các cặp thành ba cụm theo mức biến động.',
    metrics: [{ key: 'silhouette', label: 'Silhouette', digits: 2 }],
  },
  {
    id: 'm4a_volume',
    title: 'M4a · Dự báo khối lượng',
    summary: 'Dự báo khối lượng của nến kế tiếp.',
    metrics: [{ key: 'rmse', label: 'RMSE của mô hình (log khối lượng)', digits: 3 }],
    baseline: 'bằng nến trước',
  },
  {
    id: 'm4b_price',
    title: 'M4b · Dự báo giá',
    summary: 'Dự báo giá đóng cửa sau 15 phút.',
    metrics: [{ key: 'rmse', label: 'RMSE của mô hình (% giá)', digits: 3 }],
    baseline: 'giá không đổi',
  },
]

export function Models() {
  const { closed_ms } = useFeed()
  // Batch có thể đổi phiên bản khi trang đang mở, nên đọc lại theo mỗi nến đóng.
  const models = useAsync(() => feed.getModels(), [closed_ms])
  const clusters = useAsync(() => feed.getClusters(), [closed_ms])

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      <header className="flex shrink-0 items-end justify-between gap-3">
        <div>
          <h1 className="text-[15px] font-semibold">Mô hình</h1>
          <p className="text-xs text-muted-foreground">Chỉ số đánh giá đo trên tập kiểm tra.</p>
        </div>
        <p className="text-xs text-warning">Kết quả mô hình không phải khuyến nghị đầu tư.</p>
      </header>
      <div className="grid shrink-0 grid-cols-3 gap-4">
        {MODELS.map((spec) => (
          <ModelPanel key={spec.id} spec={spec} models={models} />
        ))}
      </div>
      <ClusterTable clusters={clusters} />
    </div>
  )
}
