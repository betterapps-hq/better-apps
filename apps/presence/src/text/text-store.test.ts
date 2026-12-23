import { DatabaseSync } from "node:sqlite"
import { expect, it } from "vite-plus/test"
import { createTextStore, type TextStorage } from "./text-store"

/** A database that outlives the store, as a Durable Object's does. */
function createStorage(): TextStorage {
  const database = new DatabaseSync(":memory:")
  return {
    sql: { exec: (query, ...values) => database.prepare(query).all(...(values as (string | Uint8Array)[])) },
    transactionSync(work) {
      database.exec("BEGIN")
      try {
        work()
        database.exec("COMMIT")
      } catch (error) {
        database.exec("ROLLBACK")
        throw error
      }
    }
  }
}

const bytes = (...values: number[]) => new Uint8Array(values)

it("gives back every update in order after a restart", () => {
  const storage = createStorage()
  const store = createTextStore(storage)
  expect(store.load()).toEqual([])
  store.add(bytes(1, 2))
  store.add(bytes(3))
  expect(createTextStore(storage).load()).toEqual([bytes(1, 2), bytes(3)])
})

it("takes an update that's too long for one row", () => {
  const storage = createStorage()
  const store = createTextStore(storage)
  const long = new Uint8Array(2_500_000).map((_, index) => index % 251)
  store.add(long)
  store.add(bytes(9))
  const [first, second] = createTextStore(storage).load()
  expect(Buffer.from(first ?? []).equals(Buffer.from(long))).toBe(true)
  expect(second).toEqual(bytes(9))
})

it("puts one update in place of the others, and adds more after it", () => {
  const store = createTextStore(createStorage())
  store.add(bytes(1))
  store.add(bytes(2))
  store.replaceAll(bytes(1, 2))
  store.add(bytes(3))
  expect(store.load()).toEqual([bytes(1, 2), bytes(3)])
})

it("keeps the old updates when the new one can't be saved", () => {
  const storage = createStorage()
  const store = createTextStore(storage)
  store.add(bytes(1))
  const { exec } = storage.sql
  storage.sql.exec = (query, ...values) => {
    if (query.startsWith("INSERT")) {
      throw new Error("The disk is full.")
    }
    return exec(query, ...values)
  }
  expect(() => store.replaceAll(bytes(2))).toThrow("The disk is full.")
  expect(store.load()).toEqual([bytes(1)])
})
