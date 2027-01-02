import type { Connection as ConnectionState } from "@better-apps/collaboration/client"
import { toast } from "@buildkitgg/shadcn"
import { useRouter } from "@tanstack/react-router"
import { useEffect } from "react"
import { useSpace } from "./useSpace"

/** Loads the space again when its room turns the viewer away, which takes whoever was removed out of it. */
export function useLeaveWhenRefused(connection: ConnectionState) {
  const router = useRouter()
  const { id, name } = useSpace()

  useEffect(() => {
    async function leave() {
      await router.invalidate({ sync: true })
      const { location, matches } = router.state
      const isStillIn = matches.some(({ routeId, loaderData }) => routeId === "/_space" && loaderData?.id === id)
      if (!isStillIn && location.pathname !== "/sign-in") {
        toast.add({ type: "info", title: `You’re no longer in ${name}` })
      }
    }
    if (connection === "refused") {
      void leave()
    }
  }, [connection, id, name, router])
}
