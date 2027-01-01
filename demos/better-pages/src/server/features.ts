import { attachments, type AttachmentsOptions, type StorageAdapter } from "@better-apps/attachments"
import { commentMentions, comments, commentSubjectTypes } from "@better-apps/comments"
import { mentions } from "@better-apps/mentions"
import { presence, type PresenceAdapter, type PresenceSubjects } from "@better-apps/presence"
import { reactions } from "@better-apps/reactions"
import { shortLinks } from "@better-apps/short-links"
import { defineFeature, type SubjectDefinition } from "better-apps"
import { z } from "zod"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { wordsAnchor } from "../comments/wordsAnchor.ts"
import { roomRules } from "../roomRules.ts"
import { canComment, canWrite, invitedRoles, isOwner } from "../spaces/roles.ts"
import { spaceSubject } from "../subjects.ts"
import type { PageRooms, PageDocuments } from "../text/rooms"
import { pageTexts } from "../text/textFeature.ts"
import { linkAddress } from "./linkAddress.ts"

/** The largest file, in bytes. */
const maxSize = 10 * 1024 * 1024

/** What an invite link gives whoever opens it. */
const invitation = z.object({
  /** What they may do once they've joined. */
  role: z.enum(invitedRoles),
  /** Whether they can look at the pages and join without an account. */
  guests: z.boolean()
})

export type Invitation = z.infer<typeof invitation>

/** What changes between the running app and generating its schema. */
export interface FeatureOptions {
  /** Where the app answers. */
  url: URL
  storage: StorageAdapter
  /** Signs download addresses. */
  secret: string
  /** The rooms that show who's here. */
  presence: PresenceAdapter
  /** The rooms that keep the pages' text. */
  rooms?: PageRooms | PageDocuments | undefined
  /** The space each page is in, in the same order, or `null` for one that doesn't exist. */
  spacesOf(pageIds: readonly string[]): Promise<(string | null)[]>
}

/** The records the features attach to. Everyone in a space sees all of its pages. */
export function createSubjects({ spacesOf }: Pick<FeatureOptions, "spacesOf">) {
  const pageSpaces = async (refs: readonly { subjectId: string }[]) => spacesOf(refs.map(({ subjectId }) => subjectId))
  const canViewMany: NonNullable<SubjectDefinition["canViewMany"]> = async (pairs) => {
    const spaces = await pageSpaces(pairs)
    return pairs.map(({ actor }, index) => spaces[index] !== null && actor.orgId === spaces[index])
  }
  return {
    page: {
      getOrgIds: pageSpaces,
      getOrgId: async (ref) => (await pageSpaces([ref]))[0] ?? null,
      canViewMany,
      canView: async (args, context) => (await canViewMany([args], context))[0] === true
    },
    space: {
      getOrgId: ({ subjectId }) => subjectId,
      canView: ({ actor, subjectId }) => actor.orgId === subjectId
    }
  } satisfies Record<string, SubjectDefinition>
}

/** Lets whoever opened a space's link look at its pages, when the link takes guests. */
const linkedPages = ({ spacesOf }: Pick<FeatureOptions, "spacesOf">) =>
  defineFeature({
    id: "linked-pages",
    grants: {
      getShares: async (checks, _args, { subjects }) => {
        const pages = checks.filter(({ subjectType }) => subjectType === "page")
        if (pages.length === 0) {
          return checks.map(() => [])
        }
        const spaces = await spacesOf(pages.map(({ subjectId }) => subjectId))
        const visits = await subjects.getVisitors(
          pages.map(({ actor, request }, index) => ({ actor, request, ...spaceSubject(spaces[index] ?? "") }))
        )
        const shares = new Map(
          pages.map((check, index) => [
            check,
            visits[index]?.shares.filter(({ metadata }) => metadata?.guests === true)
          ])
        )
        return checks.map((check) => shares.get(check) ?? [])
      }
    }
  })

/** Who joins a page's room. Whoever opened a link that takes guests can watch, and shows up to nobody. */
const pageRules = {
  ...roomRules.page,
  canJoinWhenShared: ({ share }) => share.metadata?.guests === true
} satisfies PresenceSubjects[string]

type SharedOptions = Omit<FeatureOptions, "storage" | "presence">
const subjects = { page: pageRules, space: roomRules.space }
const files = (secret: string) =>
  ({
    secret,
    maxSize,
    contentTypes: ["application/pdf", "image/*", "text/plain"],
    subjects: {
      [commentSubjectTypes.comment]: {
        canUpload: ({ actor }) => canComment(actor),
        canModerate: ({ actor }) => isOwner(actor),
        maxFiles: 4
      }
    }
  }) satisfies Omit<AttachmentsOptions, "storage">

export function createFeatures(options: FeatureOptions) {
  return [
    presence({ subjects, adapter: options.presence }),
    ...common(options),
    attachments({ ...files(options.secret), storage: options.storage })
  ] as const
}

export function managedFeatures(options: SharedOptions) {
  return [presence({ subjects }), ...common(options), attachments(files(options.secret))] as const
}

function common(options: SharedOptions) {
  const { rooms, url } = options
  return [
    pageTexts({ rooms, canWrite, rules: pageRules }),
    linkedPages(options),
    comments({
      subjects: { page: { canComment: ({ actor }) => canComment(actor), canModerate: ({ actor }) => isOwner(actor) } },
      anchors: [wordsAnchor]
    }),
    mentions({ sources: [commentMentions] }),
    reactions({
      subjects: { [commentSubjectTypes.comment]: { canReact: ({ actor }) => canComment(actor) } },
      emojis: ["👍", "❤️", "🎉", "😄", "👀"],
      maxPerUser: 1
    }),
    shortLinks({
      subjects: {
        space: {
          // On the app's address, since the link opens on another one.
          url: ({ subjectId }) => `${url.origin}/join/${subjectId}`,
          canShare: ({ actor }) => canWrite(actor),
          metadata: invitation
        }
      },
      ...linkAddress(url),
      canManage: ({ actor }) => canWrite(actor),
      notFound: () => new Response(null, { status: 302, headers: { location: `${url.origin}/join` } })
    })
  ] as const
}
