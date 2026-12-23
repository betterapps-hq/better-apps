// The room's own settings. The rooms app imports them too, so nothing here may use the app's server.
import type { RoomSubjects } from "@better-apps/presence/room"
import { z } from "zod"

export const roomRules = {
  invoice: {
    metadata: z.object({ selectedRows: z.array(z.string()).max(50), activeField: z.string().nullable() }),
    // Everything while the room is small, and only who's here and what they edit once it's busy.
    sends: ({ connections }) => ({
      metadata: true,
      typing: connections <= 50,
      cursors: connections <= 25,
      textSelections: connections <= 25
    })
  }
} satisfies RoomSubjects
