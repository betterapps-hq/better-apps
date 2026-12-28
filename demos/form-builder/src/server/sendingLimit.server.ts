import { sendingLimit } from "@schema"
import { subMinutes } from "date-fns"
import { db, lt, sql } from "void/db"

/** How many answers one network can send in how many minutes. A whole room can share one. */
const limit = { answers: 60, minutes: 10 }

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("")

/** Whether the network a request came from may send another answer now. Counts this one. */
export async function maySend(request: Request): Promise<boolean> {
  const network = request.headers.get("cf-connecting-ip")
  if (!network) {
    // Only Cloudflare says which network it is. On your machine there's one.
    return true
  }
  // Only a hash is kept, and a new one each day, so the table never says who answered.
  const day = new Date().toISOString().slice(0, 10)
  const key = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day} ${network}`)))
  const now = new Date()
  const isOver = sql`${sendingLimit.startedAt} < ${subMinutes(now, limit.minutes).getTime()}`
  const [row] = await db
    .insert(sendingLimit)
    .values({ key, startedAt: now, count: 1 })
    .onConflictDoUpdate({
      target: sendingLimit.key,
      set: {
        count: sql`case when ${isOver} then 1 else ${sendingLimit.count} + 1 end`,
        startedAt: sql`case when ${isOver} then ${now.getTime()} else ${sendingLimit.startedAt} end`
      }
    })
    .returning({ count: sendingLimit.count })
  return (row?.count ?? 1) <= limit.answers
}

/** Forgets the networks nobody sent from lately, since counting them starts again anyway. */
export async function forgetNetworks(): Promise<void> {
  await db.delete(sendingLimit).where(lt(sendingLimit.startedAt, subMinutes(new Date(), limit.minutes)))
}
