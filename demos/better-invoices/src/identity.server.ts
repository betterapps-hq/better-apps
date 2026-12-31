import { betterAuthIdentity } from "@better-apps/identity-better-auth"
import { auth } from "./auth.server"

/** Who requests act for: the person signed in with Better Auth, in the organization they're in, with their roles there. */
export const identity = betterAuthIdentity(auth)
