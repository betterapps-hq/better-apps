// What booking pages read on the server, as whoever opens them. Their changes go through scheduling's hooks.
import { notFound } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { omit, uniqBy } from "es-toolkit"
import { z } from "zod"
import { handoutsType } from "../files/handoutsType"
import { roomIdsOf } from "../locations/describeRoom"
import { api, app } from "../server/app.server"
import { everyPage } from "../server/everyPage"
import { findOrganization } from "../server/organizations.server"
import { orNotFound } from "../server/orNotFound"
import { hasPlace } from "./hasPlace"

/** An organization's domain or its short name, whichever is in the page's address. */
const org = z.string().min(1).max(253)

async function openOrganization(hostOrSlug: string) {
  const organization = await findOrganization(hostOrSlug)
  if (!organization) {
    throw notFound()
  }
  return organization
}

/** The organization that booking pages belong to, with its buildings and rooms. */
export const getOrganization = createServerFn({ method: "GET" })
  .validator(z.object({ org }))
  .handler(async ({ data }) => {
    const organization = await openOrganization(data.org)
    const { locations } = await app.api.locations.list({ orgId: organization.id })
    // Not everyone can know where everything is, so each page adds the addresses that whoever opens it can have.
    return { ...organization, locations: locations.map((location) => omit(location, ["address", "directions"])) }
  })

/** A building as every booking page knows it. */
export type SiteLocation = Awaited<ReturnType<typeof getOrganization>>["locations"][number]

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
    const offers = {
      eventTypes: eventTypes.flatMap((page) => page.eventTypes),
      classes: classes.flatMap(({ series }) => series)
    }
    const shown = [...offers.eventTypes, ...offers.classes].filter(({ isLocationPublic }) => isLocationPublic)
    const byDate = offers.classes.filter(({ bookedAsWhole }) => !bookedAsWhole).map(({ id }) => id)
    const [{ rooms }, { events }] = await Promise.all([
      app.api.locations.findRooms({ roomIds: roomIdsOf(shown) }),
      byDate.length
        ? scheduling.listEvents({ orgId, seriesId: byDate.slice(0, 100), limit: 100 }, visitor)
        : { events: [] }
    ])
    return {
      name,
      ...offers,
      /** Where the buildings are, by their ids. */
      addresses: Object.fromEntries(Object.values(rooms).map(({ location }) => [location.id, location.address])),
      /** The next date of each class that people sign up for by the date, by the class's id. */
      nextDates: Object.fromEntries(
        uniqBy(events, ({ seriesId }) => seriesId).map(({ seriesId, startTime, capacity, seatsLeft }) => [
          seriesId!,
          { startTime, capacity, seatsLeft }
        ])
      )
    }
  })

export type OfferedEventType = Awaited<ReturnType<typeof getOffers>>["eventTypes"][number]

export type OfferedClass = Awaited<ReturnType<typeof getOffers>>["classes"][number]

/** Where a class or a lesson is, when everyone can know. */
async function addressOf(offer: { isLocationPublic: boolean; resourceIds: readonly string[] }): Promise<string | null> {
  const { rooms } = await app.api.locations.findRooms({ roomIds: offer.isLocationPublic ? offer.resourceIds : [] })
  return Object.values(rooms)[0]?.location.address || null
}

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
      return { kind: "eventType" as const, title: eventType.title, eventType, address: await addressOf(eventType) }
    }
    const seriesId = series[0]?.id
    if (seriesId) {
      const { series: found } = await orNotFound(api.scheduling.getSeries({ seriesId }))
      return { kind: "class" as const, title: found.title, series: found, address: await addressOf(found) }
    }
    throw notFound()
  })

type Bookable = Awaited<ReturnType<typeof getBookable>>
export type BookableEventType = Extract<Bookable, { kind: "eventType" }>["eventType"]
export type BookableClass = Extract<Bookable, { kind: "class" }>["series"]

/**
 * What the app adds to a guest's booking: its title, where its rooms are, and the files its class hands out. It's a POST, so the key isn't in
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
    const known = events.filter(({ isLocationPublic, status }) => isLocationPublic || hasPlace(status))
    const { rooms } = await app.api.locations.findRooms({ roomIds: roomIdsOf(known) })
    return {
      title: first?.title ?? "Your booking",
      /** Where the rooms of their dates are, by the rooms' ids. */
      places: Object.fromEntries(
        Object.values(rooms).map(({ id, location: { address, directions } }) => [id, { address, directions }])
      ),
      handouts: classId ? (handouts[classId] ?? []) : null,
      canAddFiles: eventType?.metadata.canAddFiles ?? false
    }
  })
