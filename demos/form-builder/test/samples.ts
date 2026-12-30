// The sample café and the choir, as the app adds them in development, on a Tuesday in January.
import { form } from "@schema"
import { db } from "void/db"
import { demoReady } from "../src/demo/demo.server"
import { demoPassword, demoPeople } from "../src/demo/demoPeople"
import { app } from "../src/server/app.server"
import { answer } from "./answer"
import { restoreAll, saveAll } from "./bindings"
import { setClock } from "./clock"
import { emptyReceiver } from "./receiver"
import { workDone } from "./standIns/void"

/** When a test or a story starts. London's clocks show UTC in the winter. */
export const opening = new Date("2027-01-12T14:30:00.000Z")

export type Person = "Alex" | "Nadia" | "Theo" | "Rosa"

/** Adds the samples once, which everything after starts from. */
export async function addSamples(): Promise<void> {
  setClock(opening)
  await demoReady()
  await workDone()
  saveAll()
}

/** Puts the samples and the clock back to how they were. */
export function startOver(): void {
  restoreAll()
  emptyReceiver()
  setClock(opening)
}

/**
 * Moves the clock, and lets what was waiting for that time happen. The job that does it runs every minute, and leaves
 * what's more than D1 takes in one request, such as a hundred copies, to its next run.
 */
export async function goTo(moment: Date): Promise<void> {
  setClock(moment)
  for (let run = 1; run <= 2; run++) {
    await app.deliverEvents()
    await workDone()
  }
}

/** Signs in the way the sign-in page does. */
export async function signInAs(who: Person): Promise<void> {
  const email = demoPeople.find(({ name }) => name.startsWith(who))?.email ?? `${who.toLowerCase()}@example.com`
  const response = await answer("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: demoPassword })
  })
  if (!response.ok) {
    throw new Error(`${who} can’t sign in: ${await response.text()}`)
  }
}

/** One of the sample forms, by the end of its address. */
export async function sampleForm(slug: "whats-broken" | "volunteer" | "news" | "how-did-it-go" | "borrow-a-tool") {
  const forms = await db.select().from(form)
  const found = forms.find((row) => (slug === "borrow-a-tool" ? row.slug === null : row.slug === slug))
  if (!found) {
    throw new Error(`There’s no form “${slug}”.`)
  }
  return found
}
