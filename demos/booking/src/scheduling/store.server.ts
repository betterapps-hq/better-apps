import { schedulingStandIn } from "@schema"
import { and, db, eq } from "void/db"
import type { StandInRecord, Studio } from "./types"

/** Reads everything an organization has. */
export async function loadStudio(orgId: string): Promise<Studio> {
  const rows = await db.select().from(schedulingStandIn).where(eq(schedulingStandIn.orgId, orgId))
  return toStudio(rows.map(({ data }) => data))
}

/** Sorts records into what they are. */
export function toStudio(records: readonly StandInRecord[]): Studio {
  const studio: Studio = { eventTypes: [], classes: [], bookings: [], schedules: [], linkBookings: [] }
  for (const record of records) {
    switch (record.kind) {
      case "eventType":
        studio.eventTypes.push(record)
        break
      case "class":
        studio.classes.push(record)
        break
      case "booking":
        studio.bookings.push(record)
        break
      case "schedule":
        studio.schedules.push(record)
        break
      case "linkBookings":
        studio.linkBookings.push(record)
        break
    }
  }
  return studio
}

/** Finds one record, and the organization it belongs to. */
export async function findRecord(id: string): Promise<{ orgId: string; data: StandInRecord } | null> {
  const [row] = await db.select().from(schedulingStandIn).where(eq(schedulingStandIn.id, id))
  return row ?? null
}

/** Adds records or replaces the organization's own with the same ids, all of them or none. */
export async function saveRecords(orgId: string, records: readonly StandInRecord[]): Promise<void> {
  const [first, ...rest] = records.map((data) =>
    db
      .insert(schedulingStandIn)
      .values({ id: data.id, orgId, data })
      .onConflictDoUpdate({
        target: schedulingStandIn.id,
        set: { data },
        setWhere: eq(schedulingStandIn.orgId, orgId)
      })
  )
  if (first) {
    await db.batch([first, ...rest])
  }
}

export async function removeRecord(orgId: string, id: string): Promise<void> {
  await db.delete(schedulingStandIn).where(and(eq(schedulingStandIn.orgId, orgId), eq(schedulingStandIn.id, id)))
}
