import { randomBytes } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { hashPassword } from "better-auth/crypto"
import { escapeLiteral } from "pg"
import { seedOrganizations, seedMembers } from "./src/db/seed-organizations.ts"
import { seedInvoices, seedInvoiceLines } from "./src/db/seed.ts"
import { demoUsers } from "./src/demo-users.ts"

// Generate this migration once. Its password hashes, dates and invoice history belong to that deployment.
const [, , filename, passwordFile] = process.argv
if (!filename?.endsWith(".sql") || !passwordFile?.endsWith(".txt")) {
  throw new Error("Pass a new SQL migration path and a private password file path outside the migration directory.")
}
const password = randomBytes(24).toString("base64url")
const statements: string[] = []
function insert(table: string, row: Record<string, string | number | boolean | Date | null>) {
  const columns = Object.keys(row).map(
    (key) => '"' + key.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase()) + '"'
  )
  const values = Object.values(row).map((value) =>
    value === null ? "NULL" : escapeLiteral(value instanceof Date ? value.toISOString() : String(value))
  )
  statements.push('INSERT INTO "' + table + '" (' + columns.join(", ") + ") VALUES (" + values.join(", ") + ");")
}
const now = new Date()
for (const { name, email } of demoUsers) {
  const id = "demo-" + email.split("@")[0]
  insert("user", { id, name, email, emailVerified: true, createdAt: now, updatedAt: now })
  insert("account", {
    id,
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(password),
    createdAt: now,
    updatedAt: now
  })
}
for (const org of seedOrganizations) {
  insert("organization", org)
}
for (const { orgId, person, role } of seedMembers) {
  insert("member", {
    id: orgId + "-" + person,
    organizationId: orgId,
    userId: "demo-" + person,
    role,
    createdAt: seedOrganizations.find((org) => org.id === orgId)!.createdAt
  })
}
for (const invoice of seedInvoices) {
  insert("invoice", invoice)
}
for (const line of seedInvoiceLines) {
  insert("invoice_line", line)
}
await writeFile(passwordFile, password, { flag: "wx", mode: 0o600 })
await writeFile(filename, statements.join("\n") + "\n", { flag: "wx", mode: 0o600 })
