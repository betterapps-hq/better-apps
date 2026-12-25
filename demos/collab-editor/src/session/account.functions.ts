import { createServerFn } from "@tanstack/react-start"
import { currentActor } from "./actor.server"

/** Whether anyone is signed in, and whether they only gave a name. */
export const getAccount = createServerFn({ method: "GET" }).handler(async () => {
  const actor = await currentActor()
  return actor && { isGuest: actor.anonymous === true }
})
