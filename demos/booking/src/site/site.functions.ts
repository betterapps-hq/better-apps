// What booking pages read on the server, as whoever opens them. Their changes go through scheduling's hooks.
import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { handoutsType } from "../files/handoutsType"
import { api, app } from "../server/app.server"
import { everyPage } from "../server/everyPage"
import { findOrganization } from "../server/organizations.server"
import { orNotFound } from "../server/orNotFound"

/** An organization's domain or its short name, whichever is in the page's address. */
const org = z.string().min(1).max(253)

async function openOrganization(hostOrSlug: string) {
  const organization = await findOrganization(hostOrSlug)
  if (!organization) {
    throw notFound()
  }
  return organization
}

/** The organization that booking pages belong to. */
export const getOrganization = createServerFn({ method: "GET" })
  .validator(z.object({ org }))
  .handler(({ data }) => openOrganization(data.org))

/** What an organization offers: its public event types, and its public classes with dates left. */
export const getOffers = createServerFn({ method: "GET" })
  .validator(z.object({ org }))
  .handler(async ({ data }) => {
    const { id: orgId, name } = await openOrganization(data.org)
    // This page is the same for everyone, so it has what a signed-out visitor sees. The organization's own people would
    // get its private ones too.
    const visitor = { actor: null }
    const { scheduling } = app.api
    const [eventTypes, classes] = await Promise.all([
      everyPage((cursor) => scheduling.listEventTypes({ orgId, limit: 100, cursor }, visitor)),
      everyPage((cursor) => scheduling.listSeries({ orgId, hasEventType: false, limit: 100, cursor }, visitor))
    ])
    return {
      name,
      eventTypes: eventTypes.flatMap((page) => page.eventTypes),
      classes: classes.flatMap(({ series }) => series)
    }
  })

export type OfferedClass = Awaited<ReturnType<typeof getOffers>>["classes"][number]

/** The event type or the class at an address, when whoever opens it can see it. */
export const getBookable = createServerFn({ method: "GET" })
  .validator(z.object({ org, slug: z.string().min(1).max(80) }))
  .handler(async ({ data: { org: host, slug } }) => {
    const { id: orgId } = await openOrganization(host)
    // The app looks up the address. Whether this visitor can see what's there is up to scheduling, below.
    const { scheduling } = app.api
    const [pages, { series }] = await Promise.all([
      everyPage((cursor) => scheduling.listEventTypes({ orgId, limit: 100, cursor })),
      scheduling.listSeries({ orgId, hasEventType: false, metadata: { slug } })
    ])
    const eventTypeId = pages.flatMap(({ eventTypes }) => eventTypes).find(({ metadata }) => metadata.slug === slug)?.id
    if (eventTypeId) {
      const { eventType } = await orNotFound(api.scheduling.getEventType({ eventTypeId }))
      return { kind: "eventType" as const, title: eventType.title, eventType }
    }
    const seriesId = series[0]?.id
    if (seriesId) {
      const { series: found } = await orNotFound(api.scheduling.getSeries({ seriesId }))
      return { kind: "class" as const, title: found.title, series: found }
    }
    throw notFound()
  })

type Bookable = Awaited<ReturnType<typeof getBookable>>
export type BookableEventType = Extract<Bookable, { kind: "eventType" }>["eventType"]
export type BookableClass = Extract<Bookable, { kind: "class" }>["series"]

/**
 * What the app adds to a guest's booking: its title, and the files its class hands out. It's a POST, so the key isn't in
 * an address that servers log.
 */
export const getBookingPage = createServerFn({ method: "POST" })
  .validator(z.object({ bookingId: z.string().min(1).max(200), key: z.string().max(200).optional() }))
  .handler(async ({ data: { bookingId, key } }) => {
    // Refused for anyone but the guest: by the booking's key, or by the session it was booked in.
    const { events } = await orNotFound(api.scheduling.getBooking({ bookingId, key }))
    const [first] = events
    // Files are for people with a seat, and not for everyone waiting for one.
    const classId = events.find(({ status, eventTypeId }) => status === "confirmed" && eventTypeId === null)?.seriesId
    const { files: handouts } = classId
      ? await app.api.attachments.listFiles({ subjectType: handoutsType, subjectIds: [classId] })
      : { files: {} }
    const { eventType } = first?.eventTypeId
      ? await app.api.scheduling.getEventType({ eventTypeId: first.eventTypeId })
      : { eventType: null }
    return {
      title: first?.title ?? "Your booking",
      handouts: classId ? (handouts[classId] ?? []) : null,
      canAddFiles: eventType?.metadata.canAddFiles ?? false
    }
  })
