import { createServerFn } from "@tanstack/react-start"
import { requestTimeZone } from "../server/timeZone.server"

/** The time zone the browser saved, which the server writes times in. */
export const getTimeZone = createServerFn({ method: "GET" }).handler(() => requestTimeZone())
