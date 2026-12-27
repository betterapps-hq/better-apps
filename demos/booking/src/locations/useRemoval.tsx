import { useBetterApps } from "@better-apps/react"
import type { BetterAppsClient } from "better-apps/client"
import { useState } from "react"
import type { App } from "../appTypes"
import { useAction } from "../lib/useAction"
import { useRefusal } from "../lib/useRefusal"
import type { RoomUse } from "../server/roomUses"
import { modals } from "../ui"
import { InUseDialog } from "./InUseDialog"

interface Removal {
  /** What goes, by its name. */
  name: string
  locationId: string
  /** The room, when it isn't the whole building. */
  roomId?: string
  /** What else goes with it. */
  description: string
  /** What to do when something is still in it. */
  inUse: string
  remove: (client: BetterAppsClient<App>) => Promise<void>
  /** Leaves what's gone. */
  onRemoved: () => Promise<void>
}

/** Removes a room or a building after a last question. While something is still in it, it shows what that is instead. */
export function useRemoval({ name, locationId, roomId, description, inUse, remove, onRemoved }: Removal) {
  const client = useBetterApps<BetterAppsClient<App>>()
  const { writeError, run } = useAction()
  useRefusal(writeError)
  const [uses, setUses] = useState<readonly RoomUse[]>([])

  async function start() {
    let found: RoomUse[] | undefined
    await run(async () => {
      found = (await client.locations.listUses({ locationId, roomId })).uses
    })
    if (!found) {
      return
    }
    if (found.length) {
      setUses(found)
      return
    }
    const confirmed = await modals.confirm({
      title: `Remove ${name}?`,
      description,
      confirmLabel: "Remove",
      cancelLabel: "Keep it"
    })
    if (confirmed && (await run(() => remove(client), `${name} is removed`))) {
      await onRemoved()
    }
  }

  return {
    start,
    /** What's still in it, once that's in the way. */
    dialog: uses.length > 0 && <InUseDialog name={name} about={inUse} uses={uses} onClose={() => setUses([])} />
  }
}
