import { workflows, WorkflowsError, type HookArgs, type RunInfo } from "@better-apps/approval-workflows"
import { attachments, type AttachmentsOptions } from "@better-apps/attachments"
import { collaboration, roomHost } from "@better-apps/collaboration"
import { comments, commentSubjectTypes } from "@better-apps/comments"
import { domainHosts, domains, localHostnames, type DnsRecord } from "@better-apps/domains"
import { amazonSqs } from "@better-apps/queue-aws"
import { azureServiceBus } from "@better-apps/queue-azure"
import { cloudflareQueues } from "@better-apps/queue-cloudflare"
import { reactions } from "@better-apps/reactions"
import { shortLinks } from "@better-apps/short-links"
import { webhooks } from "@better-apps/webhooks"
import { stripe } from "@better-apps/webhooks/sources"
import {
  BetterAppsError,
  defineAction,
  defineFeature,
  type Actor,
  type SubjectArgs,
  type SubjectDefinition
} from "better-apps"
import { z } from "zod"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { appUrl } from "./app-url.ts"
import { ownStep } from "./approval.ts"
import { folderStorage } from "./folder-storage.server.ts"
import { invoiceRooms } from "./invoiceRooms.ts"
import { linkAddress } from "./link-address.ts"
import { notesHttp } from "./notes-http.ts"
import { richTextSchema } from "./rich-text-schema.ts"
import { accountantRole, isOwner, ownerRole } from "./roles.ts"
import { isWebhookEvent } from "./webhook-events.ts"
import { sendWebhook } from "./webhook-request.server.ts"

/** A note as the notes page shows it. */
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

/**
 * A tiny feature that proves the plumbing: the notes page lists an organization's notes through a loader and adds them
 * over HTTP.
 */
const notes = defineFeature({
  id: "notes",
  schema: {
    note: {
      fields: {
        orgId: { type: "string" },
        text: { type: "string" },
        authorId: { type: "string", required: false },
        createdAt: { type: "date" }
      },
      indexes: [{ fields: ["orgId", "createdAt"] }]
    }
  },
  http: notesHttp,
  actions: {
    list: defineAction({
      handler: async ({ db, identity, actor }): Promise<Note[]> => {
        if (!actor) {
          throw new BetterAppsError("UNAUTHENTICATED", "Sign in to read notes.")
        }
        if (actor.orgId === null) {
          return []
        }
        const rows = await db.findMany<NoteRow>({
          model: "notes.note",
          where: [{ field: "orgId", value: actor.orgId }],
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
        const { orgId } = actor
        if (orgId === null) {
          throw new BetterAppsError("FORBIDDEN", "Create an organization to add notes.")
        }
        const authorId = author?.type === "user" ? author.userId : null
        const note = await db.create({
          model: "notes.note",
          data: { orgId, text: input.text, authorId, createdAt: now }
        })
        return { id: note.id as string }
      }
    })
  }
})

// Loaded when a check runs rather than with this file, so generating the schema never opens the database.
const invoiceRules = async () => import("./invoices.server")
const isDraft = async (id: string) => (await import("./invoice-approval.server")).isDraft(id)
const whoApproves = async (run: RunInfo) => (await import("./invoice-approval.server")).whoApproves(run)

/** Whether someone is acting in the organization an invoice belongs to. A link to it never counts. */
const isInOrganization = async ({ actor, subjectId }: SubjectArgs) =>
  (await invoiceRules()).isInOrganization({ actor, subjectId })

/**
 * The records features attach to. An invoice belongs to one organization, and everyone in it can see it. Features keep
 * what they attach with that organization, and a link lets anyone else see only the invoice it's for.
 */
export const subjects = {
  invoice: {
    canView: isInOrganization,
    getOrgId: async ({ subjectId }) => (await invoiceRules()).orgOfInvoice(subjectId)
  }
} satisfies Record<string, SubjectDefinition>

/**
 * Comment threads on invoices. Everyone in an invoice's organization can discuss it, and so can whoever opened a link
 * that was shared for commenting. The organization's owner moderates. Threads can be for the team only, like the ones
 * that say why someone asked for changes to an invoice or rejected it.
 */
const invoiceComments = comments({
  subjects: {
    invoice: {
      canComment: isInOrganization,
      // `metadata` is what the Share dialog stored on the link. Short links and comments never read it themselves.
      canCommentWhenShared: ({ share }) => share.metadata?.canComment === true,
      canModerate: ({ actor }) => isOwner(actor),
      // A link never lets anyone see these, signed in or not.
      visibility: { team: isInOrganization }
    }
  },
  body: richTextSchema
})

/**
 * Emoji reactions on comments, from a short list. Everyone in the organization can react to a comment they can see, and
 * its owner can remove a comment's reactions.
 */
const commentReactions = reactions({
  subjects: { [commentSubjectTypes.comment]: { canModerate: ({ actor }) => isOwner(actor) } },
  emojis: ["👍", "🎉", "❤️", "👀"],
  maxPerUser: 1
})

/**
 * Refuses to change an approval from outside its organization. Workflows knows a request's people by their user ids, so
 * by itself it lets whoever asked for one, or was asked by name, go on once they've left or switched to another.
 */
function requireMember<Input>({ input, actor, run }: HookArgs<Input>): Input {
  if (actor && run && actor.orgId !== run.orgId) {
    throw new WorkflowsError("NOT_FOUND", "That record doesn't exist, or you can't see it.")
  }
  return input
}

/** Refuses to ask for changes to an invoice, or reject it, without a reason. */
function requireReason<Input extends { note?: string | undefined }>(args: HookArgs<Input>): Input {
  const input = requireMember(args)
  if (!input.note?.trim()) {
    throw new WorkflowsError("INVALID_INPUT", "Add a reason.")
  }
  return input
}

/**
 * A draft invoice is approved before it's sent, which `setInvoiceStatus` checks. An accountant checks it, and then an
 * owner approves a larger one. Without an accountant to check it, an owner approves it whatever it's for. Someone who asks
 * for changes sends it back to whoever asked for approval, and it starts again from there. Nobody approves their own
 * request, except an owner with nobody else to ask, such as in an organization they've just made.
 */
const invoiceApprovals = workflows({
  flows: {
    "invoice-approval": {
      name: "Invoice approval",
      steps: [
        { key: "check", name: "Accounts check", requires: [{ role: accountantRole, when: "hasChecker" }] },
        { key: "owner", name: "Owner approval", requires: [{ role: ownerRole, when: "needsOwner" }] },
        {
          key: ownStep,
          name: "Owner approval",
          requires: [{ role: ownerRole, when: "approvesAlone" }],
          selfApproval: true
        }
      ]
    }
  },
  conditions: {
    hasChecker: async ({ run }) => (await whoApproves(run)).hasChecker,
    needsOwner: async ({ run }) => (await whoApproves(run)).needsOwner,
    approvesAlone: async ({ run }) => (await whoApproves(run)).approvesAlone
  },
  subjects: {
    invoice: {
      flows: ["invoice-approval"],
      canStart: async (args) => (await isInOrganization(args)) && (await isDraft(args.subjectId)),
      // Whoever a step asks is in the organization, so they see the invoice for as long as they are.
      approversCanView: false
    }
  },
  canManage: ({ actor }) => isOwner(actor),
  // Someone who answered a request, or asked for it, only sees its steps while they're in its organization.
  canSeeStep: ({ actor, run }) => (actor?.orgId === run.orgId ? undefined : false),
  hooks: {
    before: {
      approve: requireMember,
      reject: requireReason,
      requestChanges: requireReason,
      retract: requireMember,
      cancel: requireMember
    }
  }
})

/**
 * Organizations' subdomains go under it, and their custom domains open in the dev server under it too. In a worktree it's
 * that copy's own name. It has to be under `localhost`, whatever address the app itself has.
 */
const zone = appUrl.hostname.endsWith(".localhost") ? appUrl.hostname : "better-invoices.localhost"

const links = linkAddress(appUrl)

/**
 * Where links open: on `btap.app`, and an organization's on its own domains once they're ready. A custom domain, such as
 * `go.acme.com`, opens in the dev server at `go.acme.com.better-invoices.localhost`.
 * Short links never import domains, so `better-apps.server.ts` connects them once the app exists.
 */
export const linkHosts = domainHosts({
  url: appUrl,
  hostnames: [new URL(links.baseUrl).hostname],
  localSuffix: zone
})

/**
 * Short links to invoices, at `/s/{code}` on `btap.app` and on an organization's domains once they're ready. Everyone in
 * an invoice's organization can share it, and a link can let anyone who has it see the invoice without signing in, and
 * comment on it when its `metadata` says so. Invoices open on the app's own address, where people are signed in,
 * whichever address the link is on. An organization's links are shared on its primary domain once that's ready, or else on
 * its first ready domain, and its domains open no other organization's links. Its owner sees and changes all of them, and
 * everyone else the ones they made.
 */
const invoiceLinks = shortLinks({
  subjects: {
    invoice: {
      url: ({ subjectId }) => `${appUrl.origin}/invoices/${subjectId}`,
      // A link is for the invoice's organization or for anyone. One that waits for sign-in would let in people from every
      // other organization, so nobody makes those.
      canShare: async (args) => !args.link.signIn && (await isInOrganization(args)),
      metadata: z.object({ canComment: z.boolean() })
    }
  },
  ...links,
  hosts: linkHosts.hosts,
  canManage: ({ actor }) => isOwner(actor)
})

/** Files up to 10 MB. */
const maxSize = 10 * 1024 * 1024

/**
 * Files on invoices and on comments. Everyone in the organization can add files to an invoice or a comment they can see.
 * Whoever added a file can take it off, and so can the organization's owner. The bytes go in a folder beside the database.
 */
const fileRules = {
  subjects: {
    invoice: {
      canModerate: ({ actor }) => isOwner(actor),
      contentTypes: ["application/pdf", "image/*", "text/plain", "text/csv"],
      maxSize,
      maxFiles: 10
    },
    [commentSubjectTypes.comment]: {
      canModerate: ({ actor }) => isOwner(actor),
      contentTypes: ["application/pdf", "image/*"],
      maxSize,
      maxFiles: 4
    }
  }
} satisfies Omit<AttachmentsOptions, "storage">
const invoiceFiles = attachments({ ...fileRules, storage: folderStorage(process.env.FILES_FOLDER ?? ".data/files") })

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
 * An organization's domains: a subdomain of `better-invoices.localhost` and custom domains. Everyone in it sees them, and
 * its owner manages them.
 */
const organizationDomains = domains({
  subdomains: { zone },
  custom: { provider: hostnames },
  dns: hostnames.dns,
  canManage: ({ actor }) => isOwner(actor)
})

/**
 * Queues at Amazon, for an app with an AWS account of its own. People's roles let that account in, so there's no made-up
 * one here.
 */
const amazonQueues = process.env.AWS_ACCOUNT_ID
  ? [
      amazonSqs({
        accountId: process.env.AWS_ACCOUNT_ID,
        credentials: {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "",
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "",
          sessionToken: process.env.AWS_SESSION_TOKEN
        },
        templateUrl: process.env.AWS_ROLE_TEMPLATE_URL
      })
    ]
  : []

/**
 * An organization's webhooks: what happens to its invoices goes to its own systems. Its owner says where, and which events.
 * On your own computer they can go to `http://localhost` too. Its owner can also connect its Stripe account, so a payment
 * that comes in there marks the invoice as paid.
 */
const hookRules = {
  canManage: ({ actor }: { actor: Actor }) => isOwner(actor),
  isOffered: ({ type }: { type: string }) => isWebhookEvent(type),
  sources: {
    stripe: stripe({
      connections: true,
      events: ["payment_intent.succeeded"],
      handle: async ({ event }) => {
        // It saves through the app, which its features are part of.
        const { recordPayment } = await import("./stripe-payments.server.ts")
        await recordPayment(event)
      }
    })
  },
  queues: [...amazonQueues, azureServiceBus(), cloudflareQueues()],
  send: sendWebhook
}
const organizationWebhooks = webhooks({
  ...hookRules,
  allowLocalAddresses: true,
  encryptionKey: "better-apps-example-webhooks-key-for-local-use-only"
})

/** The features the app enables. `better-apps.config.ts` reads them to generate their tables. */
const invoiceFeatures = [notes, invoiceComments, commentReactions, invoiceApprovals, invoiceLinks] as const

// A local room server is optional. Without a shared secret, the demo cannot issue usable tickets.
const localRooms = collaboration({
  subjects: invoiceRooms,
  host: roomHost({
    deployment: "better-invoices",
    origin: process.env.COLLAB_URL ?? "http://127.0.0.1:8091",
    secret: process.env.COLLAB_SECRET ?? crypto.randomUUID()
  })
})
export const features = [
  ...invoiceFeatures,
  organizationDomains,
  organizationWebhooks,
  invoiceFiles,
  localRooms
] as const

export const managedFeatures = [
  ...invoiceFeatures,
  domains({ custom: true, canManage: ({ actor }) => isOwner(actor) }),
  webhooks(hookRules),
  attachments(fileRules),
  collaboration({ subjects: invoiceRooms })
] as const
