import sqlite3InitModule, { type BindingSpec } from "@sqlite.org/sqlite-wasm"

const { oo1 } = await sqlite3InitModule()

/** Node's SQLite, as far as the app's database uses it, on SQLite's own build for browsers. */
class Database {
  readonly #database = new oo1.DB(":memory:")

  exec(sql: string): void {
    this.#database.exec(sql)
  }

  prepare(sql: string) {
    let rowMode: "object" | "array" = "object"
    const all = (...values: unknown[]): unknown[] =>
      this.#database.exec({
        sql,
        ...(values.length > 0 ? { bind: values as BindingSpec } : {}),
        rowMode: rowMode as "array",
        returnValue: "resultRows"
      })
    return {
      setReturnArrays: (isOn: boolean) => void (rowMode = isOn ? "array" : "object"),
      all,
      get: (...values: unknown[]) => all(...values)[0],
      run: (...values: unknown[]) => void all(...values)
    }
  }
}

/** Opens a database that's kept in memory. */
export const openDatabase = () => new Database()
