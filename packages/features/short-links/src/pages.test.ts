// Listing links a page at a time. Rows go straight into the table, so tests choose the ids, times and clicks that tie.
import { isSqlite } from "@better-apps/testing/database"
import { describe, expect, it, vi } from "vite-plus/test"
import { setup } from "../test/app.js"
import { linkModel, type LinkSort, type OwnerType } from "./index.js"

type App = ReturnType<typeof setup>
type Seed = { id: string; owner: string; orgId: string; createdBy: string; clicks?: number; minute?: number }

const sorts = ["createdAt", "clicks"] as const satisfies readonly LinkSort[]

/** Adds links to a URL to the table. */
async function insert({ app }: App, links: readonly Seed[]): Promise<void> {
  const rows = links.map(({ id, owner, orgId, createdBy, clicks = 0, minute = 0 }, index) => {
    const createdAt = new Date(Date.UTC(2026, 10, 9, 9, minute))
    const rules = { grantsView: false, signIn: false, enabled: true }
    const link = { id, code: `code-${index}`, scope: "", owner, orgId, createdBy, url: "https://docs.test/" }
    return { ...link, ...rules, clicks, createdAt, updatedAt: createdAt }
  })
  await app.db.createMany({ model: linkModel, data: rows })
}

/** Cy as each kind of caller: outside any organization, a member of Acme, and a manager of its links. */
function callers({ identity }: App) {
  const cy = identity.actor("cy")
  return {
    "no organization": { ...cy, orgId: null },
    member: cy,
    manager: { ...cy, roles: ["admin"] }
  }
}
type Caller = keyof ReturnType<typeof callers>

/** The ids on every page of a list, page by page. */
async function pages(
  app: App,
  caller: Caller,
  input: { sort: LinkSort; limit: number; owner?: OwnerType }
): Promise<string[][]> {
  const found: string[][] = []
  let cursor: string | undefined
  do {
    const page = await app.api.list({ ...input, cursor }, { actor: callers(app)[caller] })
    found.push(page.links.map((link) => link.id))
    cursor = page.cursor ?? undefined
  } while (cursor !== undefined && found.length < 200)
  return found
}

/** The queries of links that ran, with their values. */
function watchQueries({ database: { sqlite } }: App) {
  const queries: { sql: string; params: () => unknown[] }[] = []
  const prepare = sqlite.prepare.bind(sqlite)
  const spy = vi.spyOn(sqlite, "prepare").mockImplementation((sql) => {
    const statement = prepare(sql)
    if (sql.includes(`from "btapShortLinksLink"`)) {
      const all = vi.spyOn(statement, "all")
      queries.push({ sql, params: () => all.mock.calls[0] ?? [] })
    }
    return statement
  })
  return { queries, stop: () => spy.mockRestore() }
}

/** Whose links the table holds, and which lists of Cy's each kind belongs in. */
const kinds: { owner: string; orgId: string; createdBy: string; in: Caller[]; narrowed?: OwnerType }[] = [
  {
    owner: "user:cy",
    orgId: "",
    createdBy: "cy",
    in: ["no organization", "member", "manager"],
    narrowed: "user"
  },
  // Handed over by whoever made it, so it's its new owner's.
  { owner: "user:cy", orgId: "", createdBy: "solo", in: ["no organization", "member", "manager"], narrowed: "user" },
  { owner: "user:solo", orgId: "", createdBy: "cy", in: [] },
  { owner: "user:solo", orgId: "", createdBy: "solo", in: [] },
  // Owned and made by Cy, so two of a member's queries find it.
  { owner: "user:cy", orgId: "acme", createdBy: "cy", in: ["member", "manager"], narrowed: "user" },
  { owner: "user:cy", orgId: "acme", createdBy: "bob", in: ["member", "manager"], narrowed: "user" },
  { owner: "org:acme", orgId: "acme", createdBy: "cy", in: ["member", "manager"], narrowed: "org" },
  { owner: "org:acme", orgId: "acme", createdBy: "bob", in: ["manager"], narrowed: "org" },
  { owner: "user:bob", orgId: "acme", createdBy: "bob", in: ["manager"] },
  { owner: "user:cy", orgId: "globex", createdBy: "cy", in: [] },
  { owner: "org:globex", orgId: "globex", createdBy: "gus", in: [] }
]

// Eight links of each kind, over two times and two click counts, so every link ties with links of every other kind on
// each. Ids run through the kinds out of step, so no kind's links come together in a tie.
const links = kinds.flatMap((kind, group) =>
  Array.from({ length: 8 }, (_, index) => ({
    ...kind,
    id: ((group * 8 + index) * 37 + 11).toString(16).padStart(4, "0"),
    clicks: index % 2,
    minute: Math.floor(index / 2) % 2
  }))
)

/** The ids of the links that belong in a list, in its order. */
function expected(caller: Caller, sort: LinkSort, owner?: OwnerType): string[] {
  return links
    .filter((link) => link.in.includes(caller) && (owner === undefined || link.narrowed === owner))
    .sort((a, b) => (sort === "clicks" ? b.clicks - a.clicks : 0) || b.minute - a.minute || (a.id < b.id ? 1 : -1))
    .map((link) => link.id)
}

describe("a list of links", () => {
  const cases = (["no organization", "member", "manager"] as const).flatMap((caller) =>
    sorts.map((sort) => ({ caller, sort }))
  )

  it.each(cases)("has each of the caller's links once, in order: $caller, $sort", async ({ caller, sort }) => {
    const app = setup()
    await insert(app, links)
    const all = expected(caller, sort)
    expect(all).toHaveLength({ "no organization": 16, member: 40, manager: 56 }[caller])
    for (const limit of [1, 3, 7, 50]) {
      const found = await pages(app, caller, { sort, limit })
      expect(found.flat()).toEqual(all)
      // Every page but the last is full, so nothing is held back for a later one.
      expect(found.slice(0, -1).every((page) => page.length === limit)).toBe(true)
    }
  })

  it.each(cases)("narrows to the caller's own or their organization's: $caller, $sort", async ({ caller, sort }) => {
    const app = setup()
    await insert(app, links)
    for (const owner of ["user", "org"] as const) {
      expect((await pages(app, caller, { sort, limit: 3, owner })).flat()).toEqual(expected(caller, sort, owner))
    }
  })

  it("refuses a type of record that links can't point to", async () => {
    const { api, as } = setup()
    await expect(api.list({ subjectType: "invioce", subjectId: "inv-1" } as never, as("bob"))).rejects.toMatchObject({
      code: "INVALID_INPUT"
    })
  })

  it.skipIf(!isSqlite)("follows the database's order of ids, which can differ from JavaScript's", async () => {
    const app = setup()
    const { sqlite } = app.database
    // Without regard to case, `a` comes before `B`. JavaScript puts capitals first.
    const statements = sqlite
      .prepare(
        "SELECT sql FROM sqlite_master WHERE tbl_name = 'btapShortLinksLink' AND sql IS NOT NULL ORDER BY type DESC"
      )
      .all()
      .map(({ sql }) => String(sql).replace(`"id" TEXT PRIMARY KEY`, `"id" TEXT COLLATE NOCASE PRIMARY KEY`))
    sqlite.exec(["DROP TABLE btapShortLinksLink", ...statements].join(";"))
    const inside = { owner: "org:acme", orgId: "acme", createdBy: "bob" }
    const outside = { owner: "user:cy", orgId: "", createdBy: "cy" }
    await insert(app, [
      { id: "a", ...inside },
      { id: "B", ...outside },
      { id: "c", ...inside },
      { id: "D", ...outside },
      { id: "e", ...outside },
      { id: "F", ...inside }
    ])
    for (const sort of sorts) {
      for (const limit of [1, 2, 4]) {
        expect((await pages(app, "manager", { sort, limit })).flat()).toEqual(["F", "e", "D", "c", "B", "a"])
      }
    }
  })

  it.skipIf(!isSqlite)("stays under D1's limit of 100 bound parameters when a whole page ties", async () => {
    const app = setup()
    const made = Array.from({ length: 180 }, (_, index) => ({
      id: `id-${String((index * 77) % 180).padStart(3, "0")}`,
      ...[
        { owner: "user:cy", orgId: "", createdBy: "cy" },
        { owner: "user:cy", orgId: "acme", createdBy: "bob" },
        { owner: "org:acme", orgId: "acme", createdBy: "cy" }
      ][index % 3]!
    }))
    await insert(app, made)
    const watched = watchQueries(app)
    const found = await pages(app, "member", { sort: "createdAt", limit: 50 })
    watched.stop()
    expect(found.map((page) => page.length)).toEqual([50, 50, 50, 30])
    expect(found.flat()).toEqual(
      Array.from({ length: 180 }, (_, index) => `id-${String(179 - index).padStart(3, "0")}`)
    )
    expect(Math.max(...watched.queries.map(({ params }) => params().length))).toBeLessThanOrEqual(100)
  })

  it("leaves out a link removed while the page is read, and still lists the ones after it", async () => {
    const app = setup()
    const inside = { owner: "org:acme", orgId: "acme", createdBy: "bob" }
    await insert(
      app,
      ["a", "b", "c", "d"].map((id) => ({ id, ...inside }))
    )
    const { db } = app.app
    const findMany = db.findMany.bind(db)
    const spy = vi.spyOn(db, "findMany").mockImplementation(async (query) => {
      // The query that orders the ids that tie, after the links were read.
      if (query.where?.some((part) => "operator" in part && part.field === "id" && part.operator === "in")) {
        await db.deleteMany({ model: linkModel, where: [{ field: "id", value: "c" }] })
      }
      return findMany(query)
    })
    const found = await pages(app, "manager", { sort: "createdAt", limit: 1 })
    spy.mockRestore()
    expect(found).toEqual([["d"], ["b"], ["a"]])
  })
})

describe("the queries of a list", () => {
  it.skipIf(!isSqlite).each(["no organization", "member", "manager"] as const)(
    "never read everyone's links made outside any organization: %s",
    async (caller) => {
      const app = setup()
      await insert(app, links)
      const { sqlite } = app.database
      const watched = watchQueries(app)
      for (const sort of sorts) {
        for (const owner of [undefined, "user", "org"] as const) {
          await pages(app, caller, { sort, limit: 3, owner })
        }
      }
      watched.stop()
      const queries = watched.queries.map(({ sql, params }) => ({ sql, params: params() as (string | number)[] }))
      expect(queries.length).toBeGreaterThan(0)
      // A long list is one JSON text, so what's in it is looked at too.
      const isOutsideAny = (param: string | number) =>
        param === "" || (typeof param === "string" && param.startsWith("[") && JSON.parse(param).includes(""))
      // Going through the values of such a list reads no links.
      const isScan = (step: string) => step.startsWith("SCAN") && !step.startsWith("SCAN json_each ")
      /** The steps that read the whole table, or the organization index where it holds the links outside any. */
      const readingEveryones = () =>
        queries.flatMap(({ sql, params }) =>
          sqlite
            .prepare(`EXPLAIN QUERY PLAN ${sql}`)
            .all(...params)
            .map(({ detail }) => String(detail))
            .filter(
              (step) =>
                isScan(step) || (step.includes("btapShortLinksLink_orgId_createdAt_idx") && params.some(isOutsideAny))
            )
        )
      expect(readingEveryones()).toEqual([])
      // SQLite plans differently once it has statistics, as after `PRAGMA optimize`.
      sqlite.exec("ANALYZE")
      expect(readingEveryones()).toEqual([])
    }
  )
})
