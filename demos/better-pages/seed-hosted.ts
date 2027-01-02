import { randomBytes } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { hashPassword } from "better-auth/crypto"
import { escapeLiteral } from "pg"
import { demoPeople } from "./src/demo/demoPeople.ts"
import { samplePages } from "./src/demo/samplePages.ts"
import { firstDoc } from "./src/text/firstText.ts"
import { outlineOf } from "./src/text/outline.ts"

const [, , migration, passwordFile, target] = process.argv
if (!migration?.endsWith(".sql") || !passwordFile?.endsWith(".txt")) {
  throw new Error("Choose a sample migration and a new private password file.")
}
const password = randomBytes(24).toString("base64url")
const rows: string[] = []
function insert(table: string, values: Record<string, string>) {
  const keys = Object.keys(values).map((key) => '"' + key + '"')
  rows.push(
    'INSERT INTO "' +
      table +
      '" (' +
      keys.join(", ") +
      ") VALUES (" +
      Object.values(values).map(escapeLiteral).join(", ") +
      ");"
  )
}
const sqlite = target === "cloudflare"
const now = sqlite ? String(Date.now()) : new Date().toISOString()
const space = "open-day"
insert("organization", { id: space, name: "Open day", slug: space, created_at: now })
for (const [i, { email, name }] of demoPeople.entries()) {
  const id = "demo-" + email.split("@")[0]
  insert("user", { id, email, name, email_verified: sqlite ? "1" : "true", created_at: now, updated_at: now })
  insert("account", {
    id,
    account_id: id,
    user_id: id,
    provider_id: "credential",
    password: await hashPassword(password),
    created_at: now,
    updated_at: now
  })
  insert("member", { id, organization_id: space, user_id: id, role: i === 0 ? "owner" : "writer", created_at: now })
}
for (const { id } of samplePages) {
  const doc = firstDoc(id)
  insert("page", { id, org_id: space, ...outlineOf(doc), created_at: now, changed_at: now, changed_by: "demo-ada" })
  doc.destroy()
}
await writeFile(passwordFile, password, { flag: "wx", mode: 0o600 })
await writeFile(migration, rows.join("\n") + "\n", { flag: "wx", mode: 0o600 })
