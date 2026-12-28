// Trùng MockStorage của src/lib/mock/account.ts; khai báo tại đây để dùng được trước khi module đó có.
export type MockStorage = Pick<Storage, 'getItem' | 'setItem'>

export function createMemoryStorage(): MockStorage {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
  }
}
