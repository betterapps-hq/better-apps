/** People the example signs up on its first start, to sign in as and mention, with what each is there to show. */
export const demoUsers = [
  { name: "Ada Lovelace", email: "ada@example.com", part: "Owner, approves large invoices" },
  { name: "Grace Hopper", email: "grace@example.com", part: "Accountant, and owner of a second organization" },
  { name: "Alan Turing", email: "alan@example.com", part: "Member, asks for approval" }
] as const

/** Their password. They exist only in this example's local database. */
export const demoPassword = "better-apps-example"
