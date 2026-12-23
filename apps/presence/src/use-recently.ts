import { useEffect, useState } from "react"

/** Whether a value changed in the last `ms` milliseconds. A new component's first value counts as a change. */
export function useRecently(value: string, ms: number): boolean {
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled !== value
}
