import { maxIdLength, type Identity } from "better-apps"
import { z } from "zod"
import type { Person } from "./flow.js"
import { limits } from "./limits.js"
import type { AssignmentRow, ResponseRow, RunRow } from "./schema.js"

/** Someone a run knows: a user, or a person without an account, who has an `id` the app gave or an email address. */
export type Party = {
  userId: string | null
  personId: string | null
  name: string | null
  email: string | null
}

/** Someone as events carry them. A user's name comes from the identity provider. */
export type EventPerson = {
  /** The user's id, or `null` for a person without an account. */
  userId: string | null
  /** A person's id: the one the app gave, or their email address in lowercase. `null` for a user. */
  id: string | null
  name: string | null
  email: string | null
}

const id = z.string().trim().min(1).max(maxIdLength)
const name = z.string().trim().min(1).max(255)

/** Someone to ask, as the app or a browser names them. */
export const personInput = z.union([
  z.strictObject({ userId: id }),
  z.strictObject({ name, email: z.email().max(254) }),
  z.strictObject({ name, id })
])

export const peopleInput = z.array(personInput).max(limits.people)

export const nobody: Party = { userId: null, personId: null, name: null, email: null }

export function userParty(userId: string): Party {
  return { ...nobody, userId }
}

export function toParty(person: Person): Party {
  if ("userId" in person) {
    return userParty(person.userId)
  }
  if ("email" in person) {
    const email = person.email.trim().toLowerCase()
    return { userId: null, personId: email, name: person.name, email }
  }
  return { userId: null, personId: person.id, name: person.name, email: null }
}

/** A party as the app would name them, or `null` for nobody. */
export function toPerson({ userId, personId, name, email }: Party): Person | null {
  if (userId !== null) {
    return { userId }
  }
  // Someone who has been erased has no name.
  if (personId === null || name === null) {
    return null
  }
  return email === null ? { name, id: personId } : { name, email }
}

export function toEventPerson({ userId, personId, name, email }: Party): EventPerson {
  return { userId, id: personId, name, email }
}

export function isSomeone({ userId, personId }: Party): boolean {
  return userId !== null || personId !== null
}

export function starterOf(run: RunRow): Party {
  return {
    userId: run.starterUserId,
    personId: run.starterPersonId,
    name: run.starterName,
    email: run.starterEmail
  }
}

/** Who an assignment or a response names. */
export function partyOf(row: AssignmentRow | ResponseRow): Party {
  return { userId: row.userId, personId: row.personId, name: row.personName, email: row.personEmail }
}

/** The columns an assignment or a response keeps a party in. */
export function partyColumns({ userId, personId, name, email }: Party) {
  return { userId, personId, personName: name, personEmail: email }
}

/** Users' verified email addresses in lowercase, by user id. */
export type Addresses = ReadonlyMap<string, string>

const lookupSize = 90

/** Splits ids into lists of at most 90, under D1's limit of 100 bound parameters. */
export function chunks<Item>(items: readonly Item[], size = lookupSize): Item[][] {
  const lists: Item[][] = []
  for (let start = 0; start < items.length; start += size) {
    lists.push(items.slice(start, start + size))
  }
  return lists
}

export async function getUsers(identity: Identity, userIds: Iterable<string>) {
  const unique = [...new Set(userIds)]
  if (!identity.getUsers || unique.length === 0) {
    return []
  }
  const { getUsers: lookup } = identity
  const found = await Promise.all(chunks(unique).map(async (list) => lookup.call(identity, list)))
  return found.flat()
}

export async function readAddresses(identity: Identity, userIds: Iterable<string>): Promise<Addresses> {
  const users = await getUsers(identity, userIds)
  return new Map(
    users.flatMap(({ id, email, emailVerified }) => (email && emailVerified ? [[id, email.toLowerCase()]] : []))
  )
}

/**
 * The verified addresses needed to tell whether any of these people are the same one. A user and their address are one
 * person, so it only looks users up when some of the others are known by an address.
 */
export async function addressesAmong(identity: Identity, parties: readonly Party[]): Promise<Addresses> {
  const userIds = parties.flatMap(({ userId }) => userId ?? [])
  return parties.some(({ email, personId }) => email !== null || personId !== null)
    ? readAddresses(identity, userIds)
    : new Map()
}

function keysOf({ userId, personId, email }: Party, addresses: Addresses): readonly string[] {
  const address = userId === null ? undefined : addresses.get(userId)
  return [
    ...(userId === null ? [] : [`user:${userId}`]),
    ...(personId === null ? [] : [`person:${personId}`]),
    ...(email === null ? [] : [`person:${email}`]),
    ...(address === undefined ? [] : [`person:${address}`])
  ]
}

/** Whether two parties are one person: the same user, the same id or address, or a user and their verified address. */
export function isSamePerson(a: Party, b: Party, addresses: Addresses): boolean {
  const keys = keysOf(a, addresses)
  return keysOf(b, addresses).some((key) => keys.includes(key))
}

/** Leaves out anyone named twice. */
export function uniqueParties(parties: readonly Party[], addresses: Addresses): Party[] {
  const unique: Party[] = []
  for (const party of parties) {
    if (!unique.some((other) => isSamePerson(other, party, addresses))) {
      unique.push(party)
    }
  }
  return unique
}
