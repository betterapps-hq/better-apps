import { screen, waitFor, within } from "@testing-library/react"
import { expect } from "vite-plus/test"
import { openPage } from "./page"
import { openStudio, type UserId } from "./studio"

type Annex = Awaited<ReturnType<typeof makeAnnex>>

async function makeAnnex() {
  const studio = await openStudio()
  const { locationId, roomIds } = await studio.addLocation()
  // Whatever is added next is newer.
  await studio.goTo("2027-01-04T09:00")
  const [hall, drumRoom] = roomIds as [string, string]
  /** The Annex as it's saved, or nothing once it's removed. */
  const saved = async () =>
    (await studio.app.api.locations.list({ orgId: studio.orgId }, studio.as("ada"))).locations.find(
      ({ id }) => id === locationId
    )
  return { studio, locationId, hall, drumRoom, saved }
}

/** Opens The Annex on its own page. It has a Hall and a Drum room. */
export async function openAnnex(who: UserId = "ada", prepare?: (annex: Annex) => Promise<unknown>) {
  const annex = await makeAnnex()
  await prepare?.(annex)
  const router = await openPage(annex.studio, `/locations/${annex.locationId}`, who)
  await screen.findByRole("heading", { level: 1, name: "The Annex" })
  return { ...annex, router }
}

export const dialogCalled = async (name: string) => within(await screen.findByRole("dialog", { name }))

export const dialogCloses = async () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
