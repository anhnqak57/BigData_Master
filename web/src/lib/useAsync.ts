import { useEffect, useState } from 'react'

export type Async<T> = { data: T | undefined; error: boolean; reload: () => void }

/**
 * Gọi `load` khi `deps` đổi và giữ kết quả gần nhất trong lúc tải lại, để số liệu theo phút không nhấp nháy.
 * `data` là undefined cho tới lần tải đầu tiên xong; `error` là true khi lần tải gần nhất hỏng.
 */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]): Async<T> {
  const [state, setState] = useState<{ data: T | undefined; error: boolean }>({ data: undefined, error: false })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stale = false
    load().then(
      (data) => !stale && setState({ data, error: false }),
      () => !stale && setState((previous) => ({ ...previous, error: true })),
    )
    return () => {
      stale = true
    }
    // `load` đổi theo mỗi lần vẽ; chỉ `deps` của nơi gọi quyết định khi nào tải lại.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt])

  return { ...state, reload: () => setAttempt((n) => n + 1) }
}
