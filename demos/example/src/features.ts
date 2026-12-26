import { workflows, WorkflowsError, type WorkflowsEventData } from "@better-apps/approval-workflows"
import { attachments } from "@better-apps/attachments"
import { comments, commentSubjectTypes } from "@better-apps/comments"
import {
  domainHosts,
  domainModel,
  domains,
  localHostnames,
  type DnsRecord,
  type DomainRow,
  type DomainsEventData
} from "@better-apps/domains"
import { reactions } from "@better-apps/reactions"
import { shortLinks } from "@better-apps/short-links"
import { BetterAppsError, defineAction, defineFeature, type EventHandlers, type SubjectDefinition } from "better-apps"
import { z } from "zod"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { appUrl } from "./app-url.ts"
import { richText } from "./comment-format.ts"
import { folderStorage } from "./folder-storage.server.ts"
import { linkAddress } from "./link-address.ts"
import { notesHttp } from "./notes-http.ts"

/** A note as the home page shows it. */
export interface Note {
  id: string
  text: string
  authorName: string | null
  createdAt: Date
}

type NoteRow = {
  id: string
  text: string
  authorId: string | null
  createdAt: Date
}

/** A tiny feature that proves the plumbing: the home page lists notes through a loader and adds them over HTTP. */
const notes = defineFeature({
  id: "notes",
  schema: {
    note: {
      fields: {
        text: { type: "string" },
        authorId: { type: "string", required: false },
        createdAt: { type: "date", index: true }
      }
    }
  },
  http: notesHttp,
  actions: {
    list: defineAction({
      handler: async ({ db, identity, actor }): Promise<Note[]> => {
        if (!actor) {
          throw new BetterAppsError("UNAUTHENTICATED", "Sign in to read notes.")
        }
        const rows = await db.findMany<NoteRow>({
          model: "note",
          sortBy: [
            { field: "createdAt", direction: "desc" },
            { field: "id", direction: "desc" }
          ],
          limit: 20
        })
        const authorIds = [...new Set(rows.flatMap((row) => (row.authorId ? [row.authorId] : [])))]
        const authors = new Map((await identity.getUsers?.(authorIds))?.map((user) => [user.id, user.name]))
        return rows.map((row) => ({
          id: row.id,
          text: row.text,
          authorName: (row.authorId && authors.get(row.authorId)) ?? null,
          createdAt: row.createdAt
        }))
      }
    }),
    add: defineAction({
      input: z.object({ text: z.string().trim().min(1, "Write a note first.").max(500) }),
      handler: async ({ input, db, actor, author, now }): Promise<{ id: string }> => {
        if (!actor) {
          throw new BetterAppsError("UNAUTHENTICATED", "Sign in to add notes.")
        }
        const authorId = author?.type === "user" ? author.userId : null
        const note = await db.create({ model: "note", data: { text: input.text, authorId, createdAt: now } })
        return { id: note.id as string }
      }
    })
  }
})

// Loaded when a check runs rather than with this file, so generating the schema never opens the database.
const invoiceExists = async (id: string) => (await import("./invoices.server")).invoiceExists(id)
const isOwner = async (userId: string) => (await import("./people.server")).isOwner(userId)
const approvalRules = async () => import("./invoice-approval.server")

/**
 * The records features attach to. Anyone signed in can see any invoice that exists; a real app would check the
 * invoice's owner or organization here.
 */
export const subjects = {
  invoice: { canView: ({ subjectId }) => invoiceExists(subjectId) }
} satisfies Record<string, SubjectDefinition>

/**
 * Comment threads on invoices. Anyone signed in who can see one can discuss it, and so can whoever opened a link that
 * was shared for commenting. The workspace owner moderates. Threads can be for the team only, like the ones that say why
 * someone asked for changes to an invoice or rejected it.
 */
const invoiceComments = comments({
  subjects: {
    invoice: {
      canComment: ({ subjectId }) => invoiceExists(subjectId),
      // `metadata` is what the Share dialog stored on the link. Short links and comments never read it themselves.
      canCommentWhenShared: ({ share }) => share.metadata?.canComment === true,
      canModerate: ({ actor }) => isOwner(actor.userId),
      // Everyone with an account here is on the team. A link never lets anyone see these.
      visibility: { team: () => true }
    }
  },
  formats: [richText]
})

/**
 * Emoji reactions on comments, from a short list. Whoever can see a comment can react to it, and the workspace owner
 * can remove its reactions.
 */
const commentReactions = reactions({
  subjects: { [commentSubjectTypes.comment]: { canModerate: ({ actor }) => isOwner(actor.userId) } },
  emojis: ["👍", "🎉", "❤️", "👀"],
  maxPerUser: 1
})

/** Refuses to ask for changes to an invoice, or reject it, without a reason. */
function requireReason<Input extends { note?: string | undefined }>({ input }: { input: Input }) {
  if (!input.note?.trim()) {
    throw new WorkflowsError("INVALID_INPUT", "Add a reason.")
  }
  return input
}

/**
 * A draft invoice is approved before it's sent, which `setInvoiceStatus` checks. The accountant checks it, and then the
 * owner approves a larger one. Someone who asks for changes sends it back to whoever asked for approval, and it starts
 * again from there. Nobody approves their own request.
 */
const invoiceApprovals = workflows({
  flows: {
    "invoice-approval": {
      name: "Invoice approval",
      steps: [
        { key: "check", name: "Accounts check", requires: [{ group: "accounts" }] },
        { key: "owner", name: "Owner approval", requires: [{ group: "owner", when: "needsOwner" }] }
      ]
    }
  },
  groups: {
    accounts: async ({ run }) => (await approvalRules()).findCheckers(run),
    owner: async () => (await approvalRules()).findOwners()
  },
  // Reads the invoice itself, so nothing a browser sends can get it past the owner.
  conditions: { needsOwner: async ({ run }) => (await approvalRules()).needsOwner(run) },
  subjects: {
    invoice: {
      flows: ["invoice-approval"],
      canStart: async ({ subjectId }) => (await approvalRules()).isDraft(subjectId)
    }
  },
  canManage: ({ actor }) => isOwner(actor.userId),
  hooks: { before: { reject: requireReason, requestChanges: requireReason } }
})

/**
 * Posts why someone asked for changes to an invoice, or rejected it, as a comment for the team. It reacts to the
 * answer's own event, so the answer always counts, and a comment that fails is tried again.
 */
const approvalReasons = defineFeature({
  id: "approval-reasons",
  on: {
    workflows: {
      "response.recorded": async ({ data, createdAt }) =>
        (await import("./approval-reason.server")).postReason(data, createdAt)
    } satisfies EventHandlers<WorkflowsEventData>
  }
})

/**
 * The workspace's subdomains go under it, and its custom domains open in the dev server under it too. In a worktree it's
 * that copy's own name. It has to be under `localhost`, whatever address the app itself has.
 */
const zone = appUrl.hostname.endsWith(".localhost") ? appUrl.hostname : "better-invoices.localhost"

const links = linkAddress(appUrl)

/**
 * Where the workspace's links open: on `btap.app`, and on the workspace's domains once they're ready. The custom
 * domains it owns, such as `go.acme.com`, open in the dev server at `go.acme.com.better-invoices.localhost`.
 * Short links never import domains, so `better-apps.server.ts` connects them once the app exists.
 */
export const linkHosts = domainHosts({
  url: appUrl,
  hostnames: [new URL(links.baseUrl).hostname],
  localSuffix: zone
})

/**
 * Short links to invoices, at `/s/{code}` on `btap.app` and on the workspace's domains once they're ready. Whoever can
 * see an invoice can share it, and a link can let anyone who has it see the invoice without signing in, and comment on
 * it when its `metadata` says so. Invoices open on the app's own address, where people are signed in, whichever address
 * the link is on. This app has no organizations, so a ready domain opens every link. Links are shared on the workspace's
 * primary domain once it's ready, or else on its first ready domain.
 */
const invoiceLinks = shortLinks({
  subjects: {
    invoice: {
      url: ({ subjectId }) => `${appUrl.origin}/invoices/${subjectId}`,
      canShare: () => true,
      metadata: z.object({ canComment: z.boolean() })
    }
  },
  ...links,
  hosts: linkHosts.hosts
})

/** Files up to 10 MB. */
const maxSize = 10 * 1024 * 1024

/**
 * Files on invoices and on comments. Whoever can see an invoice or a comment can add files to it, whoever added a file
 * can take it off, and so can the workspace owner. The bytes go in a folder beside the database.
 */
const invoiceFiles = attachments({
  storage: folderStorage(process.env.FILES_FOLDER ?? ".data/files"),
  subjects: {
    invoice: {
      canModerate: ({ actor }) => isOwner(actor.userId),
      contentTypes: ["application/pdf", "image/*", "text/plain", "text/csv"],
      maxSize,
      maxFiles: 10
    },
    [commentSubjectTypes.comment]: {
      canModerate: ({ actor }) => isOwner(actor.userId),
      contentTypes: ["application/pdf", "image/*"],
      maxSize,
      maxFiles: 4
    }
  }
})

/**
 * Custom domains on a provider kept in memory, with its own DNS, so the example never calls Cloudflare. The provider
 * forgets its hostnames on restart, which the next check registers again.
 */
const hostnames = localHostnames({ target: `customers.${zone}` })

/** Adds records to the local DNS, as a customer would where they manage their domain. */
export function publishDemoRecords(records: readonly DnsRecord[]) {
  for (const record of records) {
    hostnames.dns.publish(record.name, record.type, record.value)
  }
}

/**
 * Plays the customer in the demo: a custom domain's records go into the local DNS as soon as it's added, so its next
 * check proves the workspace owns it, and the one after finds it ready.
 */
const demoCustomer = defineFeature({
  id: "demo-customer",
  on: {
    domains: {
      "domain.added": async ({ data: { domain } }, { db }) => {
        const row = await db.findOne<DomainRow>({ model: domainModel, where: [{ field: "id", value: domain.id }] })
        publishDemoRecords(row?.records ?? [])
      }
    } satisfies EventHandlers<DomainsEventData>
  }
})

/**
 * The workspace's domains: a subdomain of `better-invoices.localhost` and custom domains. Better Auth here has no
 * organizations, so the whole workspace shares one set, and the owner manages them.
 */
const workspaceDomains = domains({
  subdomains: { zone },
  custom: { provider: hostnames },
  dns: hostnames.dns,
  canManage: ({ actor }) => isOwner(actor.userId)
})

/** The features the app enables. `better-apps.config.ts` reads them to generate their tables. */
export const features = [
  notes,
  invoiceComments,
  commentReactions,
  invoiceApprovals,
  approvalReasons,
  invoiceLinks,
  workspaceDomains,
  demoCustomer,
  invoiceFiles
] as const
