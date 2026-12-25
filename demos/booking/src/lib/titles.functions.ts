import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { api } from "../server/app.server"
import { hostMiddleware } from "../server/hostMiddleware"
import { orNotFound } from "../server/orNotFound"

const id = z.object({ id: z.string() })

/** What an event type is called, for its page's title. */
export const getEventTypeTitle = createServerFn({ method: "GET" })
  .middleware([hostMiddleware])
  .validator(id)
  .handler(async ({ data }) => {
    const { eventType } = await orNotFound(api.scheduling.getEventType({ eventTypeId: data.id }))
    return eventType.title
  })

/** What a class is called, for its page's title. */
export const getClassTitle = createServerFn({ method: "GET" })
  .middleware([hostMiddleware])
  .validator(id)
  .handler(async ({ data }) => {
    const { series } = await orNotFound(api.scheduling.getSeries({ seriesId: data.id }))
    return series.title
  })
