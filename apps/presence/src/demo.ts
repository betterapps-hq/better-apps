// Who can open the letters. The app has no sign-in: a page says who it's for in its address, so two tabs can be two
// people.
export const people = [
  { id: "ada", name: "Ada Lovelace" },
  { id: "grace", name: "Grace Hopper" },
  { id: "alan", name: "Alan Turing" },
  { id: "katherine", name: "Katherine Johnson" }
] as const

export type PersonId = (typeof people)[number]["id"]

/** Links that share a letter with someone who isn't signed in. Only one lets them write with the others. */
export const links = [
  { id: "guest", name: "Guest", canWrite: true },
  { id: "outsider", name: "Someone without access", canWrite: false }
] as const

export type LinkId = (typeof links)[number]["id"]

/** Who a page is for: one of the people, or whoever opened one of the links. */
export type Visitor = PersonId | LinkId

export const visitors: readonly { id: Visitor; name: string }[] = [...people, ...links]

/** The header a page names its visitor in. */
export const visitorHeader = "x-demo-visitor"
