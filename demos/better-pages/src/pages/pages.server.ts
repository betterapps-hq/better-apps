import { page } from "@schema"
import type { Actor } from "better-apps"
import { and, db, desc, eq, inArray } from "void/db"
import { Doc, applyUpdate } from "yjs"
import { pageSubject } from "../subjects"
import { outlineOf } from "../text/outline"
import type { PageSummary } from "./page"

const columns = {
  id: page.id,
  title: page.title,
  words: page.words,
  changedAt: page.changedAt,
  changedBy: page.changedBy
}

/** The space each page is in, in the same order, or `null` for one that doesn't exist. */
export async function spacesOf(pageIds: readonly string[]): Promise<(string | null)[]> {
  const ids = [...new Set(pageIds)]
  const rows =
    ids.length > 0 ? await db.select({ id: page.id, orgId: page.orgId }).from(page).where(inArray(page.id, ids)) : []
  const spaces = new Map(rows.map(({ id, orgId }) => [id, orgId]))
  return pageIds.map((id) => spaces.get(id) ?? null)
}

/** A space's pages, the latest change first. */
export async function listPages(orgId: string): Promise<PageSummary[]> {
  return db.select(columns).from(page).where(eq(page.orgId, orgId)).orderBy(desc(page.changedAt), page.id)
}

type Editor = Pick<Actor, "userId"> & { orgId: string }

/** Starts an empty page, and returns its id. */
export async function addPage({ userId, orgId }: Editor): Promise<string> {
  const id = crypto.randomUUID()
  const now = new Date()
  await db.insert(page).values({ id, orgId, title: "", words: "", createdAt: now, changedAt: now, changedBy: userId })
  return id
}

/** Copies a page's title and words from its room, for the lists. */
export async function copyText({ userId, orgId }: Editor, pageId: string): Promise<void> {
  const { readPage } = await import("../server/app.server")
  const doc = new Doc()
  applyUpdate(doc, await readPage({ ...pageSubject(pageId), organizationId: orgId }))
  const outline = outlineOf(doc)
  doc.destroy()
  await db
    .update(page)
    .set({ ...outline, changedAt: new Date(), changedBy: userId })
    .where(and(eq(page.id, pageId), eq(page.orgId, orgId)))
}

/** Deletes a page for good, with its text and its comments. */
export async function removePage(orgId: string, pageId: string): Promise<void> {
  const { app, rooms } = await import("../server/app.server")
  const ref = { ...pageSubject(pageId), organizationId: orgId }
  const fence = await rooms.fence(ref)
  let removed = false
  try {
    const [deleted] = await db
      .delete(page)
      .where(and(eq(page.id, pageId), eq(page.orgId, orgId)))
      .returning()
    if (!deleted) {
      return
    }
    try {
      while (!(await app.api.comments.removeSubject(pageSubject(pageId))).done) {
        // Each call removes one batch.
      }
      removed = true
    } catch (error) {
      await db.insert(page).values(deleted)
      throw error
    }
  } finally {
    await rooms.finish(fence, removed)
  }
}
