import { BetterAppsError } from "better-apps"
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs"
import { firstText } from "../text/firstText"
import { outlineOf } from "../text/outline"
import type { PageDocuments } from "../text/rooms"
import { pool } from "./database.server"

async function withPage<T>(pageId: string, write: boolean, work: (doc: Doc) => T): Promise<T> {
  const db = await pool.connect()
  const doc = new Doc()
  try {
    // Serialize writers for this page only, including across multiple app replicas.
    if (write) {
      await db.query("BEGIN")
    }
    const { rows } = await db.query<{ document: Buffer | null }>(
      "SELECT document FROM page WHERE id=$1" + (write ? " FOR UPDATE" : ""),
      [pageId]
    )
    if (!rows[0]) {
      throw new BetterAppsError("NOT_FOUND", "That page doesn’t exist.")
    }
    applyUpdate(doc, rows[0].document ?? firstText(pageId))
    const result = work(doc)
    if (write) {
      const state = encodeStateAsUpdate(doc)
      if (state.length > 8 * 1024 * 1024) {
        throw new BetterAppsError("INVALID_INPUT", "This page is too large.")
      }
      await db.query("UPDATE page SET document=$1 WHERE id=$2", [Buffer.from(state), pageId])
      await db.query("COMMIT")
    }
    return result
  } catch (error) {
    if (write) {
      await db.query("ROLLBACK")
    }
    throw error
  } finally {
    doc.destroy()
    db.release()
  }
}

export const documents: PageDocuments = {
  outline: (pageId) => withPage(pageId, false, outlineOf),
  sync: (pageId, vector, update) =>
    withPage(pageId, update !== undefined, (doc) => {
      try {
        if (update !== undefined) {
          applyUpdate(doc, Buffer.from(update, "base64"))
        }
        return {
          vector: Buffer.from(encodeStateVector(doc)).toString("base64"),
          update: Buffer.from(encodeStateAsUpdate(doc, Buffer.from(vector, "base64"))).toString("base64")
        }
      } catch {
        throw new BetterAppsError("INVALID_INPUT", "The page update could not be read.")
      }
    })
}
