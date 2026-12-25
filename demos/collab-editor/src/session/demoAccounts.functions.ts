import { createServerFn } from "@tanstack/react-start"
import { isDemo } from "../demo/demo.server"
import { demoPassword, demoPeople } from "../demo/demoPeople"

/** The sample accounts the sign-in page offers, or `null` where the demo is off. */
export const getDemoAccounts = createServerFn({ method: "GET" }).handler(async () =>
  isDemo ? { people: demoPeople, password: demoPassword } : null
)
