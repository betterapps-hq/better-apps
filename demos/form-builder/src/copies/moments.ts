import type { CopyApp } from "./webhooks"

/** When an app can hear from a form, in the order people choose them. */
export const moments = [
  { key: "created", type: "response.created", label: "An answer comes in" },
  { key: "updated", type: "response.updated", label: "An answer is changed" },
  { key: "deleted", type: "response.deleted", label: "An answer is deleted" },
  { key: "published", type: "form.published", label: "The form is published" },
  { key: "closed", type: "form.closed", label: "The form is closed" }
] as const

type MomentKey = (typeof moments)[number]["key"]

/** Which of them someone ticked. */
export type Ticked = Record<MomentKey, boolean>

/** What a new app hears of, until someone chooses something else. */
export const usualMoments: Ticked = { created: true, updated: true, deleted: true, published: false, closed: false }

const isMoment = (type: string) => moments.some((moment) => moment.type === type)

export const toTicked = ({ events }: Pick<CopyApp, "events">): Ticked => {
  const has = (type: (typeof moments)[number]["type"]) => events.includes(type)
  return {
    created: has("response.created"),
    updated: has("response.updated"),
    deleted: has("response.deleted"),
    published: has("form.published"),
    closed: has("form.closed")
  }
}

/** The events of what's ticked. Those that an app has and that nobody can tick stay as they are. */
export const toEvents = (ticked: Ticked, before: CopyApp["events"] = []): CopyApp["events"] => [
  ...moments.filter(({ key }) => ticked[key]).map(({ type }) => type),
  ...before.filter((type) => !isMoment(type))
]

/** What a test is an example of: something the app hears of, and an answer that comes in when it can be. */
export function testTypeOf({ events }: Pick<CopyApp, "events">) {
  const offered = moments.find(({ type }) => events.includes(type))
  return offered?.type ?? "response.created"
}
