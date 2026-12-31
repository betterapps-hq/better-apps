import { useShortLinks } from "@better-apps/short-links/react"
import type { app } from "../server/app.server"
import { useSpace } from "../spaces/useSpace"
import { spaceSubject } from "../subjects"

/** Loads the space's links again, after the server gave some of them a new address. */
export function useReloadLinks() {
  const { id } = useSpace()
  const client = useShortLinks<typeof app>()
  return async () => {
    try {
      await client.load(spaceSubject(id))
    } catch (error) {
      // The invite says itself that its link didn't load.
      console.error(error)
    }
  }
}
