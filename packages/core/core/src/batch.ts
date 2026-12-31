import type { WriteResult } from "./database.js"
import type { AdapterDriver, ColumnWrite } from "./factory.js"

const ownWrite = Symbol("application write")
/** Supply a write that runs on the same transaction and returns its affected row count. */
export function transactionWrite<T extends object>(write: (tx: T) => Promise<number>): (tx: T) => Promise<number> {
  return Object.assign((tx: T) => write(tx), { [ownWrite]: true })
}
function isWrite(value: unknown): value is (tx: object) => Promise<number> {
  return typeof value === "function" && ownWrite in value
}

/** Execute a set of adapter writes on the transaction supplied by the database. */
export function transactionBatch<T extends { client: object }>(
  transaction: <R>(run: (tx: T) => Promise<R>) => Promise<R>,
  driver: (tx: T) => AdapterDriver
): Pick<AdapterDriver, "batch" | "batchWith"> {
  async function write(tx: AdapterDriver, w: ColumnWrite): Promise<WriteResult> {
    switch (w.type) {
      case "create":
        return tx.create(w)
      case "createMany":
        return (await tx.createMany(w)).length
      case "deleteMany":
        return tx.deleteMany(w)
      case "update":
        return tx.update(w)
      case "updateMany":
        return tx.updateMany(w)
      case "incrementOne":
        return tx.incrementOne(w)
    }
  }

  return {
    batch: (writes) =>
      transaction(async (conn) => {
        const tx = driver(conn)
        const results: WriteResult[] = []
        for (const w of writes) {
          results.push(await write(tx, w))
        }
        return results
      }),
    async batchWith({ queries, writes }) {
      if (!queries.every(isWrite) || (!queries.length && !writes.length)) {
        throw new TypeError("Supply adapter operations or transactionWrite callbacks.")
      }
      const unchanged = new Error("The first write changed no rows.")
      try {
        return await transaction(async (conn) => {
          const tx = driver(conn)
          for (const [i, execute] of queries.entries()) {
            const count = await execute(conn.client)
            if (!Number.isSafeInteger(count) || count < 0) {
              throw new TypeError("A transaction write must return the number of rows affected.")
            }
            if (i === 0 && count === 0) {
              throw unchanged
            }
          }
          for (const [i, w] of writes.entries()) {
            const result = await write(tx, w)
            if (!queries.length && i === 0 && (result === null || result === 0)) {
              throw unchanged
            }
          }
          return true
        })
      } catch (error) {
        if (error === unchanged) {
          return false
        }
        throw error
      }
    }
  }
}
