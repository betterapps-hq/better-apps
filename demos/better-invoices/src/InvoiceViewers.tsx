import { createCollaborationClient } from "@better-apps/collaboration/client"
import { useCollaboration } from "@better-apps/collaboration/react"
import { useBetterApps } from "@better-apps/react"
import type { BetterAppsClient } from "better-apps/client"
import { useState } from "react"
import type { App } from "./app-types"
import { invoiceRooms } from "./invoiceRooms"

type InvoiceViewersProps = { invoiceId: string }

export function InvoiceViewers({ invoiceId }: InvoiceViewersProps) {
  const client = useBetterApps<BetterAppsClient<App>>()
  const [rooms] = useState(() =>
    createCollaborationClient({
      subjects: invoiceRooms,
      connect: async (input) => client.collaboration.connect(input)
    })
  )
  const { visibleOthers } = useCollaboration(rooms.record({ subjectType: "invoice", subjectId: invoiceId }))
  if (!visibleOthers.length) {
    return null
  }
  const names = visibleOthers.map((person) => person.name || "A teammate")
  return (
    <output className="invoice-viewers" aria-label="Also viewing this invoice">
      <span className="label">Also viewing</span>
      <span>{new Intl.ListFormat("en").format(names)}</span>
    </output>
  )
}
