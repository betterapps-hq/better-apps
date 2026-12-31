import { useDomainsClient, type Domain } from "@better-apps/domains/react"
import { useInterval } from "@mantine/hooks"
import { useEffect, useEffectEvent } from "react"
import type { App } from "../appTypes"

/** Looks now and then whether a domain works yet, since the server checks it too, and says when it does. */
export function useUntilReady({ id, status, primary }: Domain, onReady: () => void) {
  const { load, setPrimary } = useDomainsClient<App>()
  useInterval(
    () => {
      if (document.visibilityState === "visible") {
        load().catch(() => undefined)
      }
    },
    10_000,
    { autoInvoke: true }
  )

  const finish = useEffectEvent(async () => {
    if (!primary) {
      // The server does this as well, for a domain that starts to work while nobody has this page open.
      await setPrimary(id).catch(() => undefined)
    }
    onReady()
  })
  useEffect(() => {
    if (status === "active") {
      void finish()
    }
  }, [status])
}
