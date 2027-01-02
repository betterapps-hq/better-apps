import { z } from "zod"

const itemId = z.object({ client: z.number(), clock: z.number() })

/** A place in a page that keeps to the words around it while others write, as Yjs describes one. */
export const place = z.object({
  type: itemId.optional(),
  tname: z.string().max(20).optional(),
  item: itemId.optional(),
  assoc: z.number().optional()
})

const caret = z.object({
  anchor: place,
  head: place,
  /** When it got there and when it started to move, on its tab's clock, which `createGlide` moves it by. */
  at: z.number(),
  since: z.number()
})

/** Where someone's caret is, and what they've selected with it. */
export type Caret = z.infer<typeof caret>

export const pageActivity = z.object({
  caret: caret.nullable(),
  /** Whether they're using their mouse, not writing or selecting, so only one mark has their name. */
  isPointing: z.boolean(),
  /**
   * The number Yjs gives this tab's changes, so others can tell whose words are new. `null` for someone who only
   * reads, whose caret is where they are and not where they write.
   */
  writer: z.number().nullable(),
  /** Goes up each time they change the comments, so everyone else reads them again. */
  said: z.number()
})
export const spaceActivity = z.object({
  /** The page they have open, or `null` on the other screens. */
  pageId: z.string().max(64).nullable(),
  /** Their caret in it, once they're writing. */
  caret: caret.nullable(),
  writer: z.number().nullable(),
  /** Goes up each time they change what the lists show, so everyone else reads them again. */
  revision: z.number()
})
export const roomRules = {
  page: {
    presence: { metadata: true, cursors: { maxConnections: 25 }, typing: { maxConnections: 50 } },
    sharedFields: { text: "richText" }
  },
  space: { presence: { metadata: true } }
} as const
