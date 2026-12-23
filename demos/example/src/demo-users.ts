/** People the example signs up on its first start, to sign in as and mention, with their part in an approval. */
export const demoUsers = [
  { name: "Ada Lovelace", email: "ada@example.com", role: "Owner", part: "approves large invoices" },
  { name: "Grace Hopper", email: "grace@example.com", role: "Accountant", part: "checks every invoice" },
  { name: "Alan Turing", email: "alan@example.com", role: "Sales", part: "asks for approval" }
] as const

/** What someone does in the workspace. */
export type Role = (typeof demoUsers)[number]["role"]

/** The workspace owner, who can delete anyone's comments and threads. */
export const ownerEmail = "ada@example.com"

/** Their password. They exist only in this example's local database. */
export const demoPassword = "better-apps-example"
