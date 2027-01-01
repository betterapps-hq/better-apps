import { mentionToken } from "@better-apps/mentions"
import { count, sql } from "drizzle-orm"
import type { app as App } from "../better-apps.server"
import { contentOf, type Block, type RichText } from "../rich-text"
import { db } from "./database.server"
import { findDemoPeople, inStudio, type Person } from "./demo-people.server"
import { sampleDate } from "./sample-date"

interface SeedComment {
  by: Person
  at: string
  /** What it says: plain text, with `@ada`, `@grace` and `@alan` for mentions, or a formatted comment. */
  text: string | RichText
  reactions?: [Person, "👍" | "🎉" | "❤️" | "👀"][]
}

interface SeedThread {
  invoiceId: string
  comments: SeedComment[]
  resolvedBy?: Person
}

const paragraph = (text: string): Block => ({ type: "paragraph", content: [{ type: "text", text }] })

const threads: SeedThread[] = [
  {
    invoiceId: "inv-1014",
    comments: [
      {
        by: "alan",
        at: "2026-11-06T10:05:00Z",
        text: {
          type: "doc",
          content: [
            paragraph("Billed from the signed quote:"),
            {
              type: "bulletList",
              content: [
                {
                  type: "listItem",
                  content: [
                    {
                      type: "paragraph",
                      content: [
                        { type: "text", text: "Five renderings at the " },
                        { type: "text", text: "competition rate", marks: [{ type: "bold" }] }
                      ]
                    }
                  ]
                },
                { type: "listItem", content: [paragraph("Eight boards, printed and mounted")] }
              ]
            },
            paragraph("They’d like it before they submit on Friday.")
          ]
        }
      }
    ]
  },
  {
    invoiceId: "inv-1002",
    comments: [
      {
        by: "grace",
        at: "2026-10-27T15:12:00Z",
        text: "This is five weeks late now. @ada should I send a final notice, or do you want to call them first?"
      },
      {
        by: "ada",
        at: "2026-10-27T16:40:00Z",
        text: "Call first. They mentioned a budget freeze when we last spoke.",
        reactions: [["grace", "👍"]]
      },
      {
        by: "alan",
        at: "2026-10-28T09:05:00Z",
        text: "I'm seeing their team this week and can raise it then.",
        reactions: [
          ["ada", "🎉"],
          ["grace", "🎉"]
        ]
      }
    ]
  },
  {
    invoiceId: "inv-1002",
    comments: [
      {
        by: "alan",
        at: "2026-08-22T11:30:00Z",
        text: "They asked whether the second revision round can be waived as a goodwill gesture."
      }
    ]
  },
  {
    invoiceId: "inv-1004",
    resolvedBy: "grace",
    comments: [
      {
        by: "alan",
        at: "2026-10-16T08:45:00Z",
        text: "19% VAT looks right, but can we confirm they don't expect a reverse charge? @grace"
      },
      {
        by: "grace",
        at: "2026-10-16T13:10:00Z",
        text: "Confirmed with their AP team. Standard rate is correct.",
        reactions: [["alan", "❤️"]]
      }
    ]
  },
  {
    invoiceId: "inv-1009",
    comments: [
      { by: "ada", at: "2026-10-21T10:00:00Z", text: "Six posters? The brief said eight." },
      {
        by: "alan",
        at: "2026-10-21T10:24:00Z",
        text: "@ada two were cut in the last round, so six is right.",
        reactions: [["ada", "👍"]]
      }
    ]
  },
  {
    invoiceId: "inv-1012",
    comments: [
      {
        by: "grace",
        at: "2026-11-02T17:20:00Z",
        text: "Sent along with the design system handoff.",
        reactions: [
          ["ada", "🎉"],
          ["alan", "🎉"]
        ]
      }
    ]
  },
  {
    invoiceId: "inv-1008",
    comments: [
      {
        by: "grace",
        at: "2026-11-05T09:15:00Z",
        text: "No answer to the second reminder. I'll hand it to collections next week unless @alan hears back."
      },
      { by: "alan", at: "2026-11-05T11:02:00Z", text: "Their project lead is back next week. I'll call then." }
    ]
  }
]

/**
 * Adds a few conversations on the studio's invoices on the first start, written through the features as the demo
 * people would write them, so the invoices have comments, mentions and reactions to look at.
 */
export async function seedComments(app: typeof App) {
  const [existing] = await db
    .select({ threads: count() })
    .from(sql`"btap_comments_thread"`)
    .where(sql`"org_id" = 'org-studio'`)
  const people = await findDemoPeople()
  if (existing?.threads || !people) {
    return
  }
  const as = (person: Person) => ({ actor: inStudio(people, person) })
  const content = ({ text }: SeedComment) =>
    typeof text === "string"
      ? { text: text.replace(/@(ada|grace|alan)\b/g, (_, person: Person) => mentionToken(people[person])) }
      : contentOf(text)

  for (const thread of threads) {
    const [first, ...replies] = thread.comments as [SeedComment, ...SeedComment[]]
    const created = await app.api.comments.createThread(
      { subjectType: "invoice", subjectId: thread.invoiceId, comment: content(first) },
      { ...as(first.by), createdAt: sampleDate(first.at) }
    )
    const commentIds = [created.comment.id]
    for (const reply of replies) {
      const written = await app.api.comments.reply(
        { threadId: created.thread.id, ...content(reply) },
        { ...as(reply.by), createdAt: sampleDate(reply.at) }
      )
      commentIds.push(written.comment.id)
    }
    for (const [index, comment] of thread.comments.entries()) {
      for (const [person, emoji] of comment.reactions ?? []) {
        await app.api.reactions.react(
          { subjectType: "comments.comment", subjectId: commentIds[index]!, emoji },
          as(person)
        )
      }
    }
    if (thread.resolvedBy) {
      await app.api.comments.resolveThread({ threadId: created.thread.id }, as(thread.resolvedBy))
    }
  }
}
