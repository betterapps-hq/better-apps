import { expect, it } from "vite-plus/test"
import { verifySqlSchema } from "./inspect.js"

it("accepts only the SQL Server unique filter for the nullable key columns", async () => {
  const schema = {
    note: { modelName: "note", fields: { place: { type: "string", required: false, unique: true } } }
  } as const
  const check = (filter: string) =>
    verifySqlSchema(schema, "mssql", async (sql) =>
      sql.includes("sys.indexes")
        ? [
            { tbl: "note", idx: "pk", col: "id", uniq: 1 },
            { tbl: "note", idx: "place_key", col: "place", uniq: 1, filter_definition: filter }
          ]
        : [
            { tbl: "note", col: "id", kind: "nvarchar", required: 1 },
            { tbl: "note", col: "place", kind: "nvarchar", required: 0 }
          ]
    )
  expect(await check("([place] IS NOT NULL)")).toEqual([])
  expect(await check("([place] IS NOT NULL AND [id] <> 'x')")).toEqual(["Missing unique index on note (place)."])
  expect(await check("([id] IS NOT NULL)")).toEqual(["Missing unique index on note (place)."])
})
