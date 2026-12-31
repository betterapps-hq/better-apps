// A music studio on the app's own features, rules and emails, with its database in memory. Ada owns it, Grace helps run
// it and Omar only teaches. Alan has a studio of his own, Noor has an account and no studio yet, and Robin
// books without an account.
import { memoryStorage } from "@better-apps/attachments"
import { localHostnames, type Domain } from "@better-apps/domains"
import { schedulingSubjectTypes, type WeeklyHours } from "@better-apps/scheduling"
import { createTestApp } from "@better-apps/testing"
import type { TestUser } from "@better-apps/testing/identity"
import type { AttachmentTypes } from "../src/appTypes"
import { handoutsType } from "../src/files/handoutsType"
import type { PlaceType } from "../src/locations/photoTypes"
import { createEventHandlers } from "../src/server/eventHandlers"
import { createFeatures } from "../src/server/features"
import type { GuestEmail } from "../src/server/guestEmails"
import { createGuestLinks } from "../src/server/guestLinks"
import { createRecords, type BookingApp } from "../src/server/records"
import { setClock } from "./clock"

const orgId = "hollis-street"
/** As its pages and emails name it. */
const organization = { id: orgId, name: "Hollis Street Music", slug: orgId }

export const users = [
  { id: "ada", name: "Ada Lovelace", email: "ada@example.com", orgId, roles: ["owner"] },
  { id: "grace", name: "Grace Hopper", email: "grace@example.com", orgId, roles: ["admin"] },
  { id: "omar", name: "Omar Haddad", email: "omar@example.com", orgId, roles: ["member"] },
  { id: "alan", name: "Alan Turing", email: "alan@example.com", orgId: "globex", roles: ["owner"] },
  { id: "noor", name: "Noor Khan", email: "noor@example.com", orgId: null, roles: [] },
  { id: "robin", anonymous: true, orgId: null, roles: [] }
] as const satisfies readonly TestUser[]

export type UserId = (typeof users)[number]["id"]

const day: WeeklyHours["MO"] = [
  ["09:00", "12:30"],
  ["13:30", "17:00"]
]

const open: [string, string] = ["10:00", "21:00"]

export interface UploadedFile {
  name: string
  contentType: string
  body: Uint8Array<ArrayBuffer>
}

/** The smallest picture there is. */
const onePixel = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (character) => character.charCodeAt(0)
)

export const timeZone = "Europe/London"

/** A moment in London in the winter, such as `2027-01-11T09:30`, when its clocks show UTC. */
export const at = (local: string) => new Date(`${local}:00.000Z`)

/** When a test or a story starts: a Monday morning. */
export const opening = at("2027-01-04T08:00")

/** Someone who books on the site, with the address their emails go to. */
export const guestCalled = (name: string) => ({
  name,
  email: `${name.toLowerCase().split(" ")[0]}@example.com`,
  timeZone
})

/** The studio before anyone has added anything. */
export function openEmptyStudio() {
  const url = new URL("http://booking.localhost")
  const emails: GuestEmail[] = []
  const { records, freeSlug } = createRecords({
    readApp: async (): Promise<BookingApp> => app,
    siteOf: async (id) => `${url.origin}/book/${id}`
  })
  const hostnames = localHostnames({ target: "customers.betterbooking.example" })
  const { features, linkHosts } = createFeatures({
    url,
    zone: url.hostname,
    hostnames,
    storage: memoryStorage(),
    secret: "a".repeat(32),
    records,
    readApi: async () => app.api,
    freeSlug
  })
  const guestLinks = createGuestLinks(async () => app)
  const on = createEventHandlers({
    sendEmail: async (email) => void emails.push(email),
    closeLinks: guestLinks.close,
    readRooms: async (roomIds) => (await app.api.locations.findRooms({ roomIds })).rooms,
    hostnames,
    readDomains: async (id): Promise<Domain[]> => (await app.api.domains.list({ orgId: id })).domains
  })
  const { app, identity } = createTestApp({ users, features, on })
  linkHosts.connect(app.api.domains)
  const { scheduling } = app.api

  /** Who makes a call. `null` is a visitor who isn't signed in, and has only what a key or a link gives them. */
  const as = (who: UserId | null) =>
    who === null ? { request: new Request(url) } : { actor: identity.actor(who), silent: false }

  /** Uploads a file onto a record the way a browser does. */
  async function addUpload(
    subjectType: AttachmentTypes["subjectType"],
    subjectId: string,
    { body, ...file }: UploadedFile,
    who: UserId = "grace"
  ): Promise<string> {
    const { attachments } = app.api
    const made = await attachments.createUpload({ ...file, size: body.length, subjectType, subjectId }, as(who))
    const { upload } = made
    await app.handler(new Request(new URL(upload.url, url), { method: upload.method, headers: upload.headers, body }))
    await attachments.completeUpload({ fileId: made.file.id }, as(who))
    return made.file.id
  }

  return {
    app,
    scheduling,
    records,
    linkHosts,
    identity,
    orgId,
    organization,
    url,
    as,
    /** The emails since the last time, and no others. */
    async readEmails() {
      await app.deliverEvents()
      return emails.splice(0).map(({ to, subject, lines }) => ({ to: to.email, subject, lines }))
    },
    /** Moves the clock, and lets what was waiting for that time happen. */
    async goTo(local: string) {
      setClock(at(local))
      await app.deliverEvents()
    },
    /** The link in a guest's emails. */
    linkOf: guestLinks.get,
    /** What the link in a guest's emails opens their booking with. */
    async keyOf(bookingId: string) {
      const link = await records.urlOf({ subjectType: schedulingSubjectTypes.booking, subjectId: bookingId })
      return new URL(link).hash.slice("#key=".length)
    },
    /** A lesson people can book with someone. */
    async addLesson(settings: Partial<Parameters<typeof scheduling.createEventType>[0]> = {}, who: UserId = "ada") {
      const { eventType } = await scheduling.createEventType(
        {
          title: "Piano lesson",
          durationMinutes: 45,
          hosts: [{ userId: who }],
          isPublic: true,
          metadata: {},
          ...settings
        },
        as("ada")
      )
      return eventType
    },
    /** Someone books a lesson at a time in London, such as `2027-01-11T09:45`. */
    async bookLesson(
      eventTypeId: string,
      name: string,
      local: string,
      settings: { recurrenceCount?: number; timeZone?: string; additionalFields?: { via?: string } } = {},
      who: UserId | null = null
    ) {
      return scheduling.book({ eventTypeId, startTime: at(local), ...guestCalled(name), ...settings }, as(who))
    },
    /** A class on Tuesdays at six, with its dates. */
    async addClass(settings: Partial<Parameters<typeof scheduling.createEvent>[0]> = {}, who: UserId = "grace") {
      const { seriesId } = await scheduling.createEvent(
        {
          title: "Beginner guitar",
          startTime: "2027-01-12T18:00",
          timeZone,
          durationMinutes: 90,
          recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=4",
          capacity: 2,
          waitlist: { mustConfirm: true, confirmWithin: 60 },
          isPublic: true,
          metadata: { question: "Do you have a guitar?" },
          ...settings
        },
        as(who)
      )
      const { events } = await scheduling.listEvents({ orgId, seriesId: seriesId!, limit: 100 })
      return { seriesId: seriesId!, dates: events.map(({ id }) => id) }
    },
    /** A file that Grace hands out to a class. */
    async addFile(seriesId: string, name: string) {
      const body = new TextEncoder().encode("E, A, D, G, B, E")
      await addUpload(handoutsType, seriesId, { name, contentType: "application/pdf", body })
    },
    /** A building that's open on weekdays from ten to nine, and on Saturdays until six. */
    async addLocation(
      settings: Partial<Parameters<typeof app.api.locations.add>[0]> = {}
    ): Promise<{ locationId: string; roomIds: string[] }> {
      return app.api.locations.add(
        {
          name: "The Annex",
          address: "4 Mill Lane, London N1 6BD",
          directions: "Through the teal double doors",
          timeZone,
          hours: { MO: [open], TU: [open], WE: [open], TH: [open], FR: [open], SA: [["10:00", "18:00"]] },
          rooms: [
            { name: "Hall", people: 16 },
            { name: "Drum room", people: 4 }
          ],
          ...settings
        },
        as("ada")
      )
    },
    /** A photo of a location or a room: the smallest there is, or another one. */
    async addPhoto(of: PlaceType, id: string, file: Partial<UploadedFile> = {}, who: UserId = "ada") {
      return addUpload(of, id, { name: "photo.png", contentType: "image/png", body: onePixel, ...file }, who)
    }
  }
}

/** Opens the studio, with everyone's working hours. */
export async function openStudio() {
  const studio = openEmptyStudio()
  for (const who of ["ada", "grace", "omar"] as const) {
    await studio.scheduling.createSchedule(
      { name: "Working hours", timeZone, hours: { MO: day, TU: day, WE: day, TH: day, FR: day }, isDefault: true },
      studio.as(who)
    )
  }
  return studio
}

/** Signs people up for a date, each on the waitlist once it's full. Gives back what each opens their booking with. */
export async function signUp(
  { scheduling, as, keyOf }: ReturnType<typeof openEmptyStudio>,
  eventId: string,
  ...names: string[]
) {
  const signedUp = []
  for (const name of names) {
    // Nobody signs up at the very same moment.
    setClock(Date.now() + 1000)
    const { booking } = await scheduling.book({ eventId, ...guestCalled(name), waitlist: true }, as(null))
    signedUp.push({ bookingId: booking.id, key: await keyOf(booking.id), status: booking.status })
  }
  return signedUp
}
