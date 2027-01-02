import { addLink, invitationOf, listSpaceLinks } from "../spaces/links.server"
import { invitedRoles } from "../spaces/roles"
import { pool } from "./database.server"

/** Create the initial links once. Leave disabled or rotated links alone on later releases. */
export async function inviteSamples() {
  const db = await pool.connect()
  try {
    await db.query("BEGIN")
    const { rows } = await db.query<{ name: string }>(`SELECT o.name FROM organization o
    JOIN member m ON m.organization_id=o.id
    WHERE o.id='open-day' AND m.user_id='demo-ada' AND m.role='owner' FOR UPDATE OF o`)
    if (rows[0]) {
      const claim = await db.query(
        "INSERT INTO demo_seed (id,started_at,finished_at) VALUES ('links',now(),now()) ON CONFLICT DO NOTHING RETURNING id"
      )
      if (claim.rowCount) {
        const actor = { userId: "demo-ada", orgId: "open-day", roles: ["owner"] }
        const existing = await listSpaceLinks(actor, actor.orgId)
        for (const role of invitedRoles) {
          if (!existing.some((link) => invitationOf(link)?.role === role)) {
            await addLink(actor, { id: actor.orgId, name: rows[0].name }, role)
          }
        }
      }
    }
    await db.query("COMMIT")
  } catch (error) {
    await db.query("ROLLBACK")
    throw error
  } finally {
    db.release()
  }
}
