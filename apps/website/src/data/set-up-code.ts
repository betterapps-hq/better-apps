/** The code in the landing page's three steps. It's here because Vite reads `import` in a page's text as a real one. */
const app = (imports: string, database: string) => `${imports}

export const app = createBetterApps({
  database: ${database},
  identity: betterAuthIdentity(auth),
  subjects: {
    invoice: {
      canView: ({ actor, subjectId }) => canRead(actor, subjectId)
    }
  },
  features: [
    comments({ subjects: { invoice: { canComment } } }),
    workflows({ flows, subjects }),
    scheduling({ canManage }),
    shortLinks({ baseUrl: "https://go.example.com" })
  ]
})`

const install = (adapter: string) => `pnpm add better-apps @better-apps/comments ${adapter}
pnpm add -D @better-apps/cli`

/** Everything in the steps that depends on how the app talks to its database. */
export const libraries = [
  {
    id: "drizzle" as const,
    name: "Drizzle",
    install: install("@better-apps/database-drizzle"),
    app: app(
      `import { drizzleAdapter } from "@better-apps/database-drizzle"
import { db } from "./db"`,
      `drizzleAdapter(db, { provider: "pg" })`
    ),
    migrate: `pnpm better-apps generate
pnpm drizzle-kit generate
pnpm drizzle-kit migrate`,
    tables: {
      file: "db.ts",
      lang: "ts" as const,
      code: `import * as features from "./better-apps-schema"
import * as schema from "./schema"

export const db = drizzle(client, {
  schema: { ...schema, ...features }
})`,
      marked: [1, 5]
    }
  },
  {
    id: "prisma" as const,
    name: "Prisma",
    install: install("@better-apps/database-prisma"),
    app: app(
      `import { prismaAdapter } from "@better-apps/database-prisma"
import { prisma } from "./db"`,
      `prismaAdapter(prisma, { provider: "postgresql" })`
    ),
    migrate: `pnpm better-apps generate
pnpm prisma migrate dev`,
    tables: {
      file: "schema.prisma",
      lang: "prisma" as const,
      code: `model Invoice {
  id    String @id
  total Int
}

// Added by better-apps generate
model BtapCommentsComment {
  id       String @id
  threadId String
  text     String
  // and the rest of its fields

  @@map("btap_comments_comment")
}`,
      marked: [6, 7, 8, 9, 10, 11, 12, 13, 14]
    }
  }
]

/** The same comment thread in the last step, whatever the database. */
export const component = `const { threads, viewer } = commentsRepository.views.useThreads(invoice)
const createThread = commentsRepository.useCreateThread()
const post = (text) =>
  createThread.mutate({ ...invoice, comment: { text } })

return viewer?.canComment && <Composer onPost={post} />`
