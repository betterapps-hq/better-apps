// Node's SQLite, as far as the site's database uses it, on SQLite's own build for browsers.
import sqlite3InitModule, { type BindingSpec, type Database } from "@sqlite.org/sqlite-wasm"

const { oo1 } = await sqlite3InitModule()

export class DatabaseSync {
  readonly #database: Database = new oo1.DB(":memory:")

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
