// Thẻ "Mô hình" của W-CHT-01.
import { Card, StateNote } from '@/components/parts'

export function ModelCard(_props: { symbol: string; closedMs: number }) {
  return (
    <Card title="Mô hình">
      <StateNote className="py-3">Chưa có mô hình. Điểm bất thường và dự báo hiện ở đây khi mô hình được nối vào.</StateNote>
    </Card>
  )
}
