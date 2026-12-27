// A small feature with one of everything a spec can have.
import { BetterAppsError, defineAction, defineFeature, defineRoute, type FeatureHttp } from "better-apps"
import { z } from "zod"

export class NotesError extends BetterAppsError {
  declare readonly code:
    | "INVALID_INPUT"
    | "NOT_FOUND"
    | "LOCKED"
    | "CONFLICT"
    | "PAYLOAD_TOO_LARGE"
    | "RATE_LIMITED"
    | "UNAUTHENTICATED"

  constructor(code: NotesError["code"]) {
    super(code, code, { status: { LOCKED: 423, PAYLOAD_TOO_LARGE: 413 }[code as string] })
  }
}

/** Who wrote a note. */
export type Author = {
  /** What people call them. */
  name: string
}

/** Something someone wrote down. */
export type Note = {
  id: string
  text: string
  color: "red" | "blue" | null
  author: Author
  /** When it was made. */
  createdAt: Date
  parent?: Note
  data: unknown
  draft?: unknown
}

/** Some of the notes. */
export type NotePage = { notes: (Note & { canEdit: boolean })[]; cursor: string | null }

/** A note on its own. */
type Found<Kind extends Note | null> = { note: Kind }

/** Who gets to see a note: one person, a whole team, or someone without an account. */
export type ShareInput = { noteId: string } & (
  | {
      kind: "person"
      /** Who to share it with. */
      userId: string
    }
  | {
      kind: "team"
      /** The team that can see it. */
      teamId: string
    }
  | {
      kind: "guest"
      /** Their id among the guests. */
      userId: string
    }
)

export type ListInput = {
  /** Only the ones with this text. */
  search?: string | undefined
  limit?: number | undefined
  color?: "red" | "blue" | ("red" | "blue")[] | undefined
  /** Only the ones for one of these places. `none`, on its own, finds the ones without. */
  place?: "home" | "work" | ("home" | "work")[] | "none" | undefined
  /** Only the ones in this folder. `null` finds the ones in none. */
  folderId?: string | null | undefined
  data?: Record<string, string> | undefined
}

const none = async () => Promise.reject(new NotesError("NOT_FOUND"))
const text = z.string().min(1).max(100)

const http = {
  listNotes: {
    method: "GET",
    path: "/notes",
    query: { limit: "number", color: "list", place: "list", folderId: "nullable", data: "json" }
  },
  createNote: {
    method: "POST",
    path: "/notes",
    created: "/notes/:note.id",
    headers: { idempotencyKey: "idempotency-key" }
  },
  copyNote: { method: "POST", path: "/notes/:noteId/copies", created: "/notes/:note.id" },
  shareNote: { method: "POST", path: "/notes/:noteId/shares" },
  updateNote: { method: "PATCH", path: "/notes/:noteId" },
  pinNote: { method: "PUT", path: "/notes/:noteId/pin" },
  deleteNote: {
    method: "DELETE",
    path: "/notes/:noteId",
    headers: { author: { name: "shown-author", kind: "json" } }
  }
} as const satisfies FeatureHttp

const noteId = z.object({ noteId: text })
const color = z.enum(["red", "blue"])
const place = z.enum(["home", "work"])

export const notes = defineFeature({
  id: "notes",
  schema: {},
  http,
  actions: {
    /**
     * Lists the notes.
     *
     * The newest comes first.
     */
    listNotes: defineAction({
      input: z
        .object({
          search: text.optional(),
          limit: z.number().int().min(1).max(50).optional(),
          color: z.union([color, z.array(color).max(2)]).optional(),
          place: z.union([z.literal("none"), z.tuple([z.literal("none")]), place, z.array(place).max(5)]).optional(),
          folderId: text.nullish(),
          data: z.record(z.string(), z.string()).optional()
        })
        .optional() as unknown as z.ZodType<ListInput | undefined, ListInput | undefined>,
      handler: none as () => Promise<NotePage>
    }),
    /**
     * Makes a note.
     * @throws INVALID_INPUT The text has a word that isn't allowed.
     * @throws LOCKED The notebook is locked.
     */
    createNote: defineAction({
      input: z.object({
        text,
        idempotencyKey: text.optional(),
        remindAt: z.date().optional(),
        orgId: text.optional().meta({ serverOnly: true })
      }),
      handler: none as () => Promise<{ note: Note }>
    }),
    /** Copies a note, unless that was done before. */
    copyNote: defineAction({ input: noteId, handler: none as () => Promise<Found<Note | null>> }),
    /** Shares a note. */
    shareNote: defineAction({
      input: z.discriminatedUnion("kind", [
        z.object({ noteId: text, kind: z.literal("person"), userId: text }),
        z.object({ noteId: text, kind: z.literal("team"), teamId: text }),
        z.object({ noteId: text, kind: z.literal("guest"), userId: text })
      ]) as z.ZodType<ShareInput, ShareInput>,
      handler: none as () => Promise<void>
    }),
    /**
     * Changes a note.
     * @throws NOT_FOUND It isn't there.
     * @throws CONFLICT It changed meanwhile.
     * @throws PAYLOAD_TOO_LARGE The text is longer than the notebook takes.
     */
    updateNote: defineAction({
      input: noteId.extend({ text: text.optional() }),
      handler: none as () => Promise<{ note: Note } | undefined>
    }),
    /** Pins a note. */
    pinNote: defineAction({ input: noteId, handler: none as () => Promise<Found<Note>> }),
    /**
     * Deletes a note.
     * @throws NOT_FOUND It isn't there.
     * @throws RATE_LIMITED Too many were deleted at once.
     */
    deleteNote: defineAction({
      input: noteId.extend({ author: z.object({ name: text }).optional() }),
      handler: none as () => Promise<void>
    }),
    importNotes: defineAction({ serverOnly: true, handler: none as () => Promise<void> })
  },
  routes: {
    /**
     * Sends a note's picture.
     * @throws NOT_FOUND It isn't there.
     */
    picture: defineRoute({
      method: "GET",
      path: "/api/apps/notes/pictures/:noteId",
      docs: {
        params: { noteId: { description: "The note's id." } },
        query: { width: { description: "How wide, in pixels.", schema: z.coerce.number().int() } },
        headers: { "If-None-Match": { description: "The `ETag` of the one it has." } },
        answers: {
          200: {
            description: "The picture.",
            headers: { ETag: "Changes when the picture does." },
            body: { type: "image/png" }
          },
          304: { description: "It has the latest one." }
        }
      },
      handler: () => new Response()
    }),
    /**
     * Takes a note from another program.
     * @throws UNAUTHENTICATED The token is missing or wrong.
     */
    receive: defineRoute({
      method: "POST",
      path: "/inbox",
      docs: {
        bearer: "The inbox's token.",
        body: { type: "application/json", schema: z.object({ text }) },
        answers: {
          200: {
            description: "It's in.",
            body: { type: "application/json", schema: z.object({ ok: z.literal(true) }) }
          }
        }
      },
      handler: () => new Response()
    })
  }
})

/** What a spec can't be made from. */
export const unfinished = defineFeature({
  id: "unfinished",
  schema: {},
  http: { silent: { method: "GET", path: "/silent" }, wrong: { method: "GET", path: "/wrong" } },
  actions: {
    silent: defineAction({ handler: none as () => Promise<void> }),
    /**
     * Has errors that don't say enough.
     * @throws MISSPELLED It isn't one of the codes.
     * @throws NOT_FOUND
     */
    wrong: defineAction({ handler: none as () => Promise<void> }),
    /** Has no address. */
    unmoved: defineAction({ handler: none as () => Promise<void> })
  },
  routes: {
    /** Says nothing about what it answers. */
    bare: defineRoute({ method: "GET", path: "/bare", handler: () => new Response() })
  }
})

/** A feature named after its one main thing. */
export const pinBoards = defineFeature({
  id: "pinBoards",
  schema: {},
  http: {
    list: { method: "GET", path: "/" },
    get: { method: "GET", path: "/:boardId" },
    listPins: { method: "GET", path: "/subjects/:subjectType/:subjectId/top-pins" }
  },
  actions: {
    /** Lists the boards. */
    list: defineAction({ handler: none as () => Promise<{ boards: string[] }> }),
    /** Reads a board. */
    get: defineAction({ input: z.object({ boardId: text }), handler: none as () => Promise<{ board: string }> }),
    /** Lists what's pinned to a record. */
    listPins: defineAction({
      input: z.object({ subjectType: text, subjectId: text }),
      handler: none as () => Promise<{ pins: string[] }>
    })
  },
  routes: {
    /** Shows a board to visitors. */
    get: defineRoute({
      method: "GET",
      path: "/boards/:boardId",
      docs: { answers: { 200: { description: "The board." } } },
      handler: () => new Response()
    })
  }
})
