import { eq } from "drizzle-orm"
import { user } from "./db/auth-schema"
import { db } from "./db/database.server"
import { demoUsers, ownerEmail, type Role } from "./demo-users"

/** Someone's role in the workspace, or `null` when they signed up themselves. */
export async function roleOf(userId: string): Promise<Role | null> {
  const [found] = await db.select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1)
  return demoUsers.find((person) => person.email === found?.email)?.role ?? null
}

/** Whether someone owns the workspace, which lets them moderate comments. A real app would read their role. */
export async function isOwner(userId: string): Promise<boolean> {
  const [found] = await db.select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1)
  return found?.email === ownerEmail
}
