import { useRouter } from "@tanstack/react-router"
import { useEffect, useRef } from "react"
import type { SpaceRoom } from "./SpaceRoomContext"

/** Milliseconds to wait before loading again, so several changes cost one load. */
const waitMs = 1000

/** Loads the space again after someone else changes it, or comes in for the first time. */
export function useFollowChanges(others: SpaceRoom["others"], memberIds: readonly string[]) {
  const router = useRouter()
  const seen = useRef(new Map<string, number>())
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    let hasNews = false
    for (const { id, userId, metadata } of others) {
      const revision = metadata?.revision ?? 0
      const isStranger = !seen.current.has(id) && userId !== null && !memberIds.includes(userId)
      hasNews ||= isStranger || revision > (seen.current.get(id) ?? revision)
      seen.current.set(id, revision)
    }
    if (hasNews) {
      timer.current ??= setTimeout(() => {
        timer.current = undefined
        void router.invalidate()
      }, waitMs)
    }
  }, [others, memberIds, router])

  useEffect(() => () => clearTimeout(timer.current), [])
}
