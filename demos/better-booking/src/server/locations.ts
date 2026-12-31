// The buildings an organization teaches in and their rooms, as a feature of this app. Scheduling knows when each is open
// and what has it. The names, the addresses, how many people fit and the photos are the app's.
import type { attachments, StorageAdapter } from "@better-apps/attachments"
import { SchedulingError, type Schedule } from "@better-apps/scheduling"
import { chunk, groupBy, keyBy, pick, uniq } from "@buildkitgg/typescript-utils"
import {
  BetterAppsError,
  defineAction,
  defineFeature,
  type ActionContext,
  type BetterApp,
  type DatabaseAdapter
} from "better-apps"
import { z } from "zod"
// With their extensions, because generating the schema loads this file in Node without a bundler.
import { weekdays } from "../lib/weekdays.ts"
import { locationsHttp } from "../locations/locationsHttp.ts"
import { locationType, roomType, type PlaceType } from "../locations/photoTypes.ts"
import { findRoomUses, type RoomUse } from "./roomUses.ts"
import { isManager, type bookingScheduling } from "./schedulingRules.ts"

type LocationRow = {
  id: string
  orgId: string
  name: string
  address: string
  directions: string
  /** Scheduling's schedule with its opening hours. */
  scheduleId: string
  createdAt: Date
}

type RoomRow = {
  /** Scheduling's id for it too, so an event's `resourceIds` are the rooms it has. */
  id: string
  locationId: string
  name: string
  people: number
  createdAt: Date
}

export interface Photo {
  id: string
  url: string
}

export interface Room extends Pick<RoomRow, "id" | "name" | "people"> {
  photo: Photo | null
}

export interface Location extends Pick<LocationRow, "id" | "name" | "address" | "directions"> {
  photo: Photo | null
  schedule: Schedule
  /** In the order they were added. */
  rooms: Room[]
}

/** A room and where it is, for whoever comes to it. */
export interface RoomAddress extends Pick<RoomRow, "id" | "name"> {
  location: Pick<LocationRow, "id" | "name" | "address" | "directions">
}

/** Reads rooms by their ids, for what has them. The ones that are gone aren't in it. */
export type ReadRooms = (roomIds: readonly string[]) => Promise<Record<string, RoomAddress>>

/** The features this one asks. The app has them once it's made. */
export type ReadApi = () => Promise<
  BetterApp<
    [
      ReturnType<typeof bookingScheduling>,
      ReturnType<typeof attachments<{ storage: StorageAdapter; subjects: Record<PlaceType, object> }>>
    ]
  >["api"]
>

const name = z.string().trim().min(1).max(60)
const place = z.object({
  name,
  address: z.string().trim().max(200),
  /** Such as "Through the teal double doors". */
  directions: z.string().trim().max(200)
})
const room = z.object({ name, people: z.number().int().min(1).max(1000) })
const locationId = z.string().min(1).max(200)
const roomId = z.string().min(1).max(200)
/** Scheduling checks that they're times, and in order. */
const hours = z.partialRecord(z.enum(weekdays), z.array(z.tuple([z.string(), z.string()]).readonly()).readonly())

/** The most rooms that an organization can have, which is how many scheduling can say at once when each is taken. */
const mostRooms = 100

type Caller = Pick<ActionContext<unknown>, "actor" | "trusted">

/** The organization that a location is made in or read from. */
function orgOf({ actor, trusted }: Caller, asked: string | undefined): string {
  const orgId = trusted ? asked : actor?.orgId
  if (!orgId) {
    throw new BetterAppsError("UNAUTHENTICATED", "Sign in to see locations.")
  }
  return orgId
}

/** Lets the people who run an organization through, and the app's own code. */
function requireManager({ actor, trusted }: Caller): void {
  if (!trusted && !(actor && isManager(actor))) {
    throw new BetterAppsError("FORBIDDEN", "Only owners and admins can change locations.")
  }
}

const inOrder = [
  { field: "createdAt", direction: "asc" },
  { field: "id", direction: "asc" }
] as const

export function locations(readApi: ReadApi) {
  /** One location that the caller can change. */
  async function findLocation(context: Caller & { db: DatabaseAdapter }, id: string): Promise<LocationRow> {
    requireManager(context)
    const found = await context.db.findOne<LocationRow>({
      model: "locations.location",
      where: [{ field: "id", value: id }]
    })
    if (!found || (!context.trusted && found.orgId !== context.actor?.orgId)) {
      throw new BetterAppsError("NOT_FOUND", "That location is gone.")
    }
    return found
  }

  /** One room that the caller can change, with its building. */
  async function findRoom(
    context: Caller & { db: DatabaseAdapter },
    id: string
  ): Promise<{ room: RoomRow; location: LocationRow }> {
    const found = await context.db.findOne<RoomRow>({ model: "locations.room", where: [{ field: "id", value: id }] })
    if (!found) {
      throw new BetterAppsError("NOT_FOUND", "That room is gone.")
    }
    return { room: found, location: await findLocation(context, found.locationId) }
  }

  /** The newest photo of each place that has one. */
  async function readPhotos(subjectType: PlaceType, ids: string[]): Promise<Map<string, Photo>> {
    const { attachments } = await readApi()
    // It lists the files of twenty records at a time.
    const pages = await Promise.all(
      chunk(ids, 20).map(async (subjectIds) => attachments.listFiles({ subjectType, subjectIds }))
    )
    return new Map(
      pages
        .flatMap(({ files }) => Object.entries(files))
        .flatMap(([id, files]) => {
          const file = files?.findLast(({ url }) => url !== null)
          return file ? [[id, { id: file.id, url: file.url! }]] : []
        })
    )
  }

  async function removePhotos(subjectType: PlaceType, subjectId: string): Promise<void> {
    const { attachments } = await readApi()
    let isDone = false
    while (!isDone) {
      isDone = (await attachments.removeSubject({ subjectType, subjectId })).done
    }
  }

  /** Makes a room that's open whenever its building is. Scheduling keeps two things from having it at once. */
  async function newRoom(
    { orgId, id, scheduleId }: LocationRow,
    values: z.output<typeof room>,
    createdAt: Date
  ): Promise<RoomRow> {
    const { resource } = await (await readApi()).scheduling.createResource({ orgId, scheduleId })
    return { id: resource.id, locationId: id, ...values, createdAt }
  }

  /** Refuses more rooms than an organization can have. */
  async function requireSpace(db: DatabaseAdapter, orgId: string, added: number): Promise<void> {
    const buildings = await db.findMany<Pick<LocationRow, "id">>({
      model: "locations.location",
      where: [{ field: "orgId", value: orgId }],
      select: ["id"]
    })
    const locationIds = buildings.map(({ id }) => id)
    const rooms = await db.count({
      model: "locations.room",
      where: [{ field: "locationId", operator: "in", value: locationIds }]
    })
    if (rooms + added > mostRooms) {
      throw new BetterAppsError(
        "CONFLICT",
        `You can have up to ${mostRooms} rooms. Remove one that you don’t use first.`
      )
    }
  }

  /** Takes rooms away, or none of them while something still needs one. `title` is what they are together. */
  async function deleteRooms(
    db: DatabaseAdapter,
    { rooms, orgId, title }: { rooms: readonly RoomRow[]; orgId: string; title: string }
  ): Promise<void> {
    const { scheduling } = await readApi()
    const inUse = () =>
      new BetterAppsError("CONFLICT", `${title} is still in use. Give what’s in it another room first.`)
    // Before any of them goes, since a building goes with all of its rooms or not at all.
    if ((await findRoomUses(scheduling, { orgId, roomIds: rooms.map(({ id }) => id) })).length) {
      throw inUse()
    }
    for (const { id } of rooms) {
      // Something can still have taken it a moment ago.
      await scheduling.deleteResource({ resourceId: id }).catch((error: unknown) => {
        throw error instanceof SchedulingError && error.code === "CONFLICT" ? inUse() : error
      })
      await db.deleteMany({ model: "locations.room", where: [{ field: "id", value: id }] })
      await removePhotos(roomType, id)
    }
  }

  const roomsOf = async (db: DatabaseAdapter, id: string) =>
    db.findMany<RoomRow>({ model: "locations.room", where: [{ field: "locationId", value: id }] })

  const orgOfLocation = async (db: DatabaseAdapter, id: string) =>
    (await db.findOne<LocationRow>({ model: "locations.location", where: [{ field: "id", value: id }] }))?.orgId ?? null

  return defineFeature({
    id: "locations",
    schema: {
      location: {
        fields: {
          orgId: { type: "string", index: true },
          name: { type: "string" },
          address: { type: "string" },
          directions: { type: "string" },
          scheduleId: { type: "string" },
          createdAt: { type: "date" }
        }
      },
      room: {
        fields: {
          locationId: { type: "string", index: true, references: { model: "location", field: "id" } },
          name: { type: "string" },
          people: { type: "number" },
          createdAt: { type: "date" }
        }
      }
    },
    http: locationsHttp,
    // Their photos are on the booking page, where anyone can see them.
    subjects: {
      [locationType]: {
        canView: () => true,
        publicRead: true,
        getOrgId: async ({ subjectId }, { db }) => orgOfLocation(db, subjectId)
      },
      [roomType]: {
        canView: () => true,
        publicRead: true,
        getOrgId: async ({ subjectId }, { db }) => {
          const found = await db.findOne<RoomRow>({
            model: "locations.room",
            where: [{ field: "id", value: subjectId }]
          })
          return found && orgOfLocation(db, found.locationId)
        }
      }
    },
    actions: {
      /** An organization's locations with their hours and rooms, in the order they were added. */
      list: defineAction({
        input: z.object({ orgId: z.string().optional() }).optional(),
        handler: async (context): Promise<{ locations: Location[] }> => {
          const { db, input } = context
          const orgId = orgOf(context, input?.orgId)
          const rows = await db.findMany<LocationRow>({
            model: "locations.location",
            where: [{ field: "orgId", value: orgId }],
            sortBy: inOrder
          })
          if (!rows.length) {
            return { locations: [] }
          }
          const { scheduling } = await readApi()
          const ids = rows.map(({ id }) => id)
          const [rooms, photos, { schedules }] = await Promise.all([
            db.findMany<RoomRow>({
              model: "locations.room",
              where: [{ field: "locationId", operator: "in", value: ids }],
              sortBy: inOrder
            }),
            readPhotos(locationType, ids),
            // Every schedule without a person is a building's.
            scheduling.listSchedules({ userId: null, orgId })
          ])
          const roomPhotos = await readPhotos(
            roomType,
            rooms.map(({ id }) => id)
          )
          const roomsIn = groupBy(rooms, (each) => each.locationId)
          const hoursOf = keyBy(schedules, (each) => each.id)
          return {
            locations: rows.map(({ id, name: title, address, directions, scheduleId }) => ({
              id,
              name: title,
              address,
              directions,
              photo: photos.get(id) ?? null,
              schedule: hoursOf[scheduleId]!,
              rooms: (roomsIn[id] ?? []).map((each) => ({
                id: each.id,
                name: each.name,
                people: each.people,
                photo: roomPhotos.get(each.id) ?? null
              }))
            }))
          }
        }
      }),
      /** Where some rooms are. Only the app's own code asks, since it knows who can know. */
      findRooms: defineAction({
        input: z.object({ roomIds: z.array(roomId).readonly() }),
        serverOnly: true,
        handler: async ({ db, input: { roomIds } }): Promise<{ rooms: Record<string, RoomAddress> }> => {
          if (!roomIds.length) {
            return { rooms: {} }
          }
          const rooms = await db.findMany<RoomRow>({
            model: "locations.room",
            where: [{ field: "id", operator: "in", value: [...roomIds] }]
          })
          const buildings = await db.findMany<LocationRow>({
            model: "locations.location",
            where: [{ field: "id", operator: "in", value: uniq(rooms.map((each) => each.locationId)) }]
          })
          const byId = new Map(buildings.map((each) => [each.id, pick(each, ["id", "name", "address", "directions"])]))
          return {
            rooms: Object.fromEntries(
              rooms.map(({ id, name: title, locationId: building }) => [
                id,
                { id, name: title, location: byId.get(building)! }
              ])
            )
          }
        }
      }),
      /** Adds a building with its hours and its first rooms. Gives back their ids, in the same order. */
      add: defineAction({
        input: place.extend({
          orgId: z.string().optional(),
          timeZone: z.string().min(1).max(100),
          hours,
          rooms: z.array(room).max(50)
        }),
        handler: async (context): Promise<{ locationId: string; roomIds: string[] }> => {
          requireManager(context)
          const { orgId: asked, timeZone, hours: open, rooms, ...values } = context.input
          const orgId = orgOf(context, asked)
          await requireSpace(context.db, orgId, rooms.length)
          const { scheduling } = await readApi()
          const { schedule } = await scheduling.createSchedule({
            userId: null,
            orgId,
            name: values.name,
            timeZone,
            hours: open
          })
          const { now, db } = context
          const row = { id: crypto.randomUUID(), orgId, ...values, scheduleId: schedule.id, createdAt: now }
          const roomRows: RoomRow[] = []
          for (const [index, each] of rooms.entries()) {
            // A millisecond apart, so they stay in this order.
            roomRows.push(await newRoom(row, each, new Date(now.getTime() + index)))
          }
          await db.batch([
            { type: "create", model: "locations.location", data: row },
            { type: "createMany", model: "locations.room", data: roomRows }
          ])
          return { locationId: row.id, roomIds: roomRows.map(({ id }) => id) }
        }
      }),
      /** Changes what it's called and where it is. Its hours are scheduling's to change. */
      update: defineAction({
        input: place.extend({ locationId }),
        handler: async (context): Promise<void> => {
          const { locationId: id, ...values } = context.input
          await findLocation(context, id)
          await context.db.update({ model: "locations.location", where: [{ field: "id", value: id }], update: values })
        }
      }),
      /** What keeps a building from being removed, or one of its rooms. */
      listUses: defineAction({
        input: z.object({ locationId, roomId: roomId.optional() }),
        handler: async (context): Promise<{ uses: RoomUse[] }> => {
          const { db, input } = context
          const { id, orgId } = await findLocation(context, input.locationId)
          const roomIds = (await roomsOf(db, id)).map((each) => each.id)
          const { scheduling } = await readApi()
          return {
            uses: await findRoomUses(scheduling, {
              orgId,
              roomIds: input.roomId === undefined ? roomIds : roomIds.filter((each) => each === input.roomId)
            })
          }
        }
      }),
      /** Removes a building and its rooms, unless one of them is still in use. */
      remove: defineAction({
        input: z.object({ locationId }),
        handler: async (context): Promise<void> => {
          const { db, input } = context
          const { id, orgId, name: title, scheduleId } = await findLocation(context, input.locationId)
          await deleteRooms(db, { rooms: await roomsOf(db, id), orgId, title })
          await db.deleteMany({ model: "locations.location", where: [{ field: "id", value: id }] })
          await (await readApi()).scheduling.deleteSchedule({ scheduleId })
          await removePhotos(locationType, id)
        }
      }),
      addRoom: defineAction({
        input: room.extend({ locationId }),
        handler: async (context): Promise<{ roomId: string }> => {
          const { locationId: id, ...values } = context.input
          const location = await findLocation(context, id)
          await requireSpace(context.db, location.orgId, 1)
          const row = await newRoom(location, values, context.now)
          await context.db.create({ model: "locations.room", data: row })
          return { roomId: row.id }
        }
      }),
      updateRoom: defineAction({
        input: room.extend({ roomId }),
        handler: async (context): Promise<void> => {
          const { roomId: id, ...values } = context.input
          await findRoom(context, id)
          await context.db.update({ model: "locations.room", where: [{ field: "id", value: id }], update: values })
        }
      }),
      removeRoom: defineAction({
        input: z.object({ roomId }),
        handler: async (context): Promise<void> => {
          const { room: found, location } = await findRoom(context, context.input.roomId)
          await deleteRooms(context.db, { rooms: [found], orgId: location.orgId, title: found.name })
        }
      })
    }
  })
}
