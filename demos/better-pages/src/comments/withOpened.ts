interface Listed {
  id: string
  status: string
  createdAt: Date
}

/** A list's threads, newest first, with the opened one in its place when the list hasn't loaded that far. */
export function withOpened<T extends Listed>(threads: readonly T[], status: T["status"], opened: T | null): T[] {
  const isMissing = opened?.status === status && !threads.some(({ id }) => id === opened.id)
  return isMissing ? [...threads, opened].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()) : [...threads]
}
