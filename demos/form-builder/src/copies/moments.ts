import type { CopyApp } from "./webhooks"

const answerMoments = [
  { key: "created", type: "response.created", label: "An answer comes in" },
  { key: "updated", type: "response.updated", label: "An answer is changed" },
  { key: "deleted", type: "response.deleted", label: "An answer is deleted" }
] as const

/** When an app can hear from one form, in the order people choose them. */
const ofOneForm = [
  ...answerMoments,
  { key: "published", type: "form.published", label: "The form is published" },
  { key: "closed", type: "form.closed", label: "The form is closed" }
] as const

/** An app for one form goes when the form does, so only one for all forms can hear of that. */
const ofAllForms = [
  ...answerMoments,
  { key: "published", type: "form.published", label: "A form is published" },
  { key: "closed", type: "form.closed", label: "A form is closed" },
  { key: "formDeleted", type: "form.deleted", label: "A form is deleted" }
] as const

type Moment = (typeof ofOneForm)[number] | (typeof ofAllForms)[number]

/** What people choose from. */
export const momentsOf = (isForAll: boolean): readonly Moment[] => (isForAll ? ofAllForms : ofOneForm)

/** Which of them someone ticked. */
export type Ticked = Record<Moment["key"], boolean>

/** What a new app hears of, until someone chooses something else. */
export const usualMoments: Ticked = {
  created: true,
  updated: true,
  deleted: true,
  published: false,
  closed: false,
  formDeleted: false
}

export const toTicked = ({ events }: Pick<CopyApp, "events">): Ticked => {
  const has = (type: Moment["type"]) => events.includes(type)
  return {
    created: has("response.created"),
    updated: has("response.updated"),
    deleted: has("response.deleted"),
    published: has("form.published"),
    closed: has("form.closed"),
    formDeleted: has("form.deleted")
  }
}

/** The events of what's ticked. Those that an app has and that nobody can tick stay as they are. */
export function toEvents(ticked: Ticked, isForAll: boolean, before: CopyApp["events"] = []): CopyApp["events"] {
  const offered = momentsOf(isForAll)
  return [
    ...offered.filter(({ key }) => ticked[key]).map(({ type }) => type),
    ...before.filter((type) => !offered.some((moment) => moment.type === type))
  ]
}

/** Whether nothing is ticked that people can see. */
export const isNoneTicked = (ticked: Ticked, isForAll: boolean): boolean =>
  momentsOf(isForAll).every(({ key }) => !ticked[key])

/** What a test is an example of: something the app hears of, and an answer that comes in when it can be. */
export function testTypeOf({ events }: Pick<CopyApp, "events">) {
  const offered = ofAllForms.find(({ type }) => events.includes(type))
  return offered?.type ?? "response.created"
}
