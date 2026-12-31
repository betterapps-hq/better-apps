import { sendingLimit } from "@schema"
import { subMinutes } from "date-fns"
import { db, lt, sql } from "void/db"
import { digestOf } from "./digest"

/** How many answers one network can send in how many minutes. A whole room can share one. */
const limit = { answers: 60, minutes: 10 }

/** Whether the network a request came from may send another answer now. Counts this one. */
export async function maySend(request: Request): Promise<boolean> {
  const network = request.headers.get("cf-connecting-ip")
  if (!network) {
    // Only Cloudflare says which network it is. On your machine there's one.
    return true
  }
  // Only a hash is kept, and a new one each day, so the table never says who answered.
  const day = new Date().toISOString().slice(0, 10)
  const key = await digestOf(`${day} ${network}`)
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
