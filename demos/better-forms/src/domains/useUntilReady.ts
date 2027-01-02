import { domainsRepository, type Domain } from "@better-apps/domains/react"
import { useEffect, useEffectEvent } from "react"

/** Looks now and then whether a domain works yet, since the server checks it too, and says when it does. */
export function useUntilReady({ id, status, primary }: Domain, onReady: () => void) {
  domainsRepository.useListDomains(undefined, { refetchInterval: status === "active" ? false : 10_000 })
  const { mutateAsync: setPrimary } = domainsRepository.useSetPrimaryDomain(id)
  const finish = useEffectEvent(async () => {
    if (!primary) {
      // The server does this as well, for a domain that starts to work while nobody has this page open.
      await setPrimary({ domainId: id, primary: true }).catch(() => undefined)
    }
    onReady()
  })
  useEffect(() => {
    if (status === "active") {
      void finish()
    }
  }, [status])
}
