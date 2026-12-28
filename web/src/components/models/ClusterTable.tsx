import { Card, StateNote } from '@/components/parts'
import { CLUSTER_VI, compactUsdt, num } from '@/lib/format'
import type { CoinCluster } from '@/lib/types'
import type { Async } from '@/lib/useAsync'

const ORDER = Object.keys(CLUSTER_VI)

export function ClusterTable({ clusters }: { clusters: Async<CoinCluster[]> }) {
  const { data } = clusters
  return (
    <Card title="Cụm coin hiện tại" className="shrink-0">
      {data?.length ? (
        <table className="w-full text-right text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="py-1.5 text-left font-medium">Cặp</th>
              <th scope="col" className="text-left font-medium">Cụm</th>
              <th scope="col" className="font-medium">Độ lệch chuẩn return (%)</th>
              <th scope="col" className="font-medium">Khối lượng trung bình (USDT)</th>
              <th scope="col" className="font-medium">Đột biến mỗi ngày</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {[...data]
              .sort((a, b) => ORDER.indexOf(a.cluster) - ORDER.indexOf(b.cluster))
              .map((row) => (
                <tr key={row.symbol} className="border-t">
                  <th scope="row" className="py-1.5 text-left font-medium">{row.symbol}</th>
                  <td className="text-left font-sans">{CLUSTER_VI[row.cluster]}</td>
                  <td>{num(row.return_std_pct, 2)}</td>
                  <td>{compactUsdt(row.avg_quote_volume)}</td>
                  <td>{num(row.spikes_per_day, 1)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      ) : data ? (
        <StateNote>Chưa có mô hình phân cụm.</StateNote>
      ) : clusters.error ? (
        <StateNote onRetry={clusters.reload}>Không tải được bảng cụm.</StateNote>
      ) : (
        <StateNote>Đang tải bảng cụm…</StateNote>
      )}
    </Card>
  )
}
