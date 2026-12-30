import {
  createBetterApps,
  type AppEvents,
  type BetterApp,
  type BetterAppsFeature,
  type CreateBetterAppsOptions,
  type DatabaseLimits
} from "better-apps"
import { testDatabase, type TestDatabase } from "./database.js"
import { testIdentity, type TestIdentity, type TestUser } from "./identity.js"

export { testDatabase, type StatementListener, type TestDatabase, type WriteListener } from "./database.js"
export { databaseKind, databaseKinds, isSqlite, type DatabaseKind } from "./kinds.js"
export { countsQueries, limitQueries } from "./limitQueries.js"
export { testIdentity, testUserHeader, type TestIdentity, type TestUser } from "./identity.js"

export { recordTelemetry } from "./telemetry.js"

/** Options for `createTestApp`: the app's options, with test users instead of a database and an identity. */
export type CreateTestAppOptions<
  Features extends readonly BetterAppsFeature[],
  Events extends AppEvents = Record<never, never>
> = Omit<CreateBetterAppsOptions<Features, Events>, "database" | "identity"> & {
  users?: readonly TestUser[] | undefined
  /** What the database takes, for tests of what happens then. SQLite and D1 have those of D1's free plan without it. */
  limits?: DatabaseLimits | undefined
}

/** Creates an app on a fresh database, with a test identity for the given users. */
export function createTestApp<
  const Features extends readonly BetterAppsFeature[],
  const Events extends AppEvents = Record<never, never>
>({
  users = [],
  limits,
  ...options
}: CreateTestAppOptions<Features, Events>): {
  app: BetterApp<Features, Events>
  database: TestDatabase
  identity: TestIdentity
} {
  const database = testDatabase({ limits })
  const identity = testIdentity(users)
  const app = createBetterApps<Features, Events>({ ...options, database, identity } as CreateBetterAppsOptions<
    Features,
    Events
  >)
  return { app, database, identity }
}
