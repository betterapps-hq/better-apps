import type { DatabaseAdapterFactory, DatabaseSchema } from "@better-apps/core"
import type { BetterApp, CreateBetterAppsOptions } from "./app"
import type { AppEvents } from "./app-events"
import type { BetterAppsFeature } from "./feature"
import type { BetterAppsOptions } from "./options"
import { getFeatureTables } from "./tables"

/** Resource roles shared between features. A role can have several consumers. */
const capabilities = ["storage", "rooms", "hostnames", "subdomains", "webhookKey", "sweep"] as const
export type Capability = (typeof capabilities)[number]

/** Select a provider-managed database. Omit the adapter to use the engine's default. */
export type ManagedDatabase = {
  engine: string
  adapter?: string
  /** Generated ORM tables, when the selected adapter needs them. Never included in a plan. */
  schema?: Record<string, unknown>
}

/** Only advertise engines the provider can provision, migrate and bind. Factories must work offline. */
export type DatabaseCapabilities = {
  defaultEngine: string
  engines: Readonly<
    Record<
      string,
      {
        defaultAdapter: string
        validate?(request: ManagedDatabase, tables: DatabaseSchema): void
        adapters: Readonly<Record<string, (schema?: Record<string, unknown>) => DatabaseAdapterFactory>>
      }
    >
  >
}

export type PlannedDatabase = { mode: "managed"; engine: string; adapter: string } | { mode: "external" }

export type DeploymentTarget = {
  project: string
  environment: string
  database: PlannedDatabase
  features: readonly string[]
  requirements: Partial<Record<Capability, readonly string[]>>
}

export type PlannedResource = {
  key: string
  service: string
  name: string
  purpose: string
  mode: "managed" | "external"
  action?: "create" | "reuse" | "external" | "blocked"
  reason?: string
}

export type DeploymentPlan = DeploymentTarget & {
  web?: "tanstack-start"
  provider: string
  region: string
  account?: string
  resources: readonly PlannedResource[]
}

/** An independent, append-only SQL history for a feature or the core. Versions start at one. */
export type FeatureMigration = {
  feature: string
  version: number
  checksum: string
  sql: string
}

/** A live plan approved by the caller and the inputs needed to build the same app. */
export type DeploymentRequest = {
  plan: DeploymentPlan
  configPath: string
  migrations?: string
  featureMigrations?: readonly FeatureMigration[]
  cliPath: string
}

/** Server-side bindings. Each feature package owns the contract of its adapter. */
export type DeploymentProvider = {
  name: string
  databases: DatabaseCapabilities
  plan(target: DeploymentTarget): DeploymentPlan
  inspect?(plan: DeploymentPlan): Promise<DeploymentPlan>
  apply?(request: DeploymentRequest): Promise<void>
  binding(key: Exclude<Capability, "sweep" | "subdomains"> | "dns"): unknown
}

/** Describing the feature must never require credentials or a running service. */
export type ManagedFeature<F extends BetterAppsFeature = BetterAppsFeature> = {
  definition: BetterAppsFeature & { id: F["id"] }
  bind(provider: DeploymentProvider, project: string): F
}

export type Deployment = {
  config: BetterAppsOptions
  plan(environment: string): DeploymentPlan
  inspect(environment: string): Promise<DeploymentPlan>
  apply?(request: DeploymentRequest): Promise<void>
}

type Input = BetterAppsFeature | ManagedFeature
type Bound<Inputs extends readonly Input[]> = {
  [I in keyof Inputs]: Inputs[I] extends ManagedFeature<infer F>
    ? F
    : Inputs[I] extends BetterAppsFeature
      ? Inputs[I]
      : never
}

export type ManagedOptions<Inputs extends readonly Input[], Events extends AppEvents> = Omit<
  CreateBetterAppsOptions<Bound<Inputs>, Events>,
  "features" | "database"
> & {
  name: string
  provider: DeploymentProvider
  database?: DatabaseAdapterFactory | ManagedDatabase
  features: Inputs
}

export type ManagedApp<Inputs extends readonly Input[], Events extends AppEvents> = BetterApp<Bound<Inputs>, Events> & {
  deployment: Deployment
}

function resolveDatabase(
  provider: DeploymentProvider,
  request?: DatabaseAdapterFactory | ManagedDatabase
): {
  plan: PlannedDatabase
  validate?(tables: DatabaseSchema): void
  database: DatabaseAdapterFactory
} {
  if (typeof request === "function") {
    return { plan: { mode: "external" }, database: request }
  }
  const { engines, defaultEngine } = provider.databases
  const engine = request === undefined ? defaultEngine : request.engine
  if (typeof engine !== "string" || !Object.hasOwn(engines, engine)) {
    throw new Error(
      `${provider.name} cannot provision ${engine}. Choose a managed database (${Object.keys(engines).join(", ")}) or supply an existing database adapter.`
    )
  }
  const { adapters, defaultAdapter, validate } = engines[engine]!
  const adapter = request?.adapter === undefined ? defaultAdapter : request.adapter
  if (typeof adapter !== "string" || !Object.hasOwn(adapters, adapter)) {
    throw new Error(
      `${provider.name} cannot use ${adapter} with managed ${engine}. Choose an adapter from ${Object.keys(adapters).join(", ")}.`
    )
  }
  const plan: PlannedDatabase = { mode: "managed", engine, adapter }
  // Delay constructing the driver until schema generation or the first runtime call.
  let factory: DatabaseAdapterFactory | undefined
  const schema = request?.schema
  return {
    plan,
    validate(tables) {
      validate?.({ engine, adapter, ...(schema ? { schema } : {}) }, tables)
    },
    database(options) {
      factory ??= adapters[adapter]!(schema)
      return factory(options)
    }
  }
}

function describe(project: string, features: readonly BetterAppsFeature[], database: PlannedDatabase) {
  if (typeof project !== "string" || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(project) || project.length > 63) {
    throw new Error(
      "Choose an app name of up to 63 lowercase letters, digits and single hyphens, starting with a letter."
    )
  }
  const requirements: Partial<Record<Capability, string[]>> = {}
  for (const feature of features) {
    if (feature.id === "app" || !/^[A-Za-z][\w-]*$/.test(feature.id)) {
      throw new Error("Choose a valid feature id other than app.")
    }
    for (const capability of new Set(feature.requires)) {
      if (!capabilities.includes(capability)) {
        throw new Error(`The ${feature.id} feature requests an unsupported service.`)
      }
      const consumers = (requirements[capability] ??= [])
      consumers.push(feature.id)
    }
  }
  for (const ids of Object.values(requirements)) {
    ids.sort()
  }
  return {
    project,
    features: features.map((f) => f.id).sort(),
    database,
    requirements
  }
}

function sameDatabase(left: PlannedDatabase, right: PlannedDatabase) {
  if (left.mode === "external" || right.mode === "external") {
    return left.mode === right.mode
  }
  return left.engine === right.engine && left.adapter === right.adapter
}

/** Only accessing the running app binds adapters. Inspection uses the same definitions as schema generation. */
export function managedApp<Inputs extends readonly Input[], Events extends AppEvents>(
  options: ManagedOptions<Inputs, Events>,
  start: (options: CreateBetterAppsOptions<Bound<Inputs>, Events>) => BetterApp<Bound<Inputs>, Events>,
  validateSubjects: (options: CreateBetterAppsOptions) => void
): ManagedApp<Inputs, Events> {
  const { name, provider, features, database, ...rest } = options
  const definitions = features.map((f) => ("definition" in f ? f.definition : f))
  const resolved = resolveDatabase(provider, database)
  const tables = getFeatureTables(definitions)
  const description = describe(name, definitions, resolved.plan)
  const config = { features: definitions, database: resolved.database }
  validateSubjects({ ...config, identity: options.identity, subjects: options.subjects })
  const deployment: Deployment = {
    config,
    ...(provider.apply
      ? {
          apply: async (request: DeploymentRequest) => {
            const { plan } = request
            if (
              plan.provider !== provider.name ||
              plan.project !== name ||
              !sameDatabase(plan.database, resolved.plan)
            ) {
              throw new Error("The deployment target changed. Review the plan again.")
            }
            await provider.apply!(request)
          }
        }
      : {}),
    plan(environment) {
      if (
        typeof environment !== "string" ||
        !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(environment) ||
        environment.length > 63
      ) {
        throw new Error(
          "Choose an environment of up to 63 lowercase letters, digits and single hyphens, starting with a letter."
        )
      }
      resolved.validate?.(tables)
      return provider.plan({ ...description, environment, database: { ...description.database } })
    },
    async inspect(environment) {
      if (!provider.inspect) {
        throw new Error("This provider only supports offline plans.")
      }
      return provider.inspect(deployment.plan(environment))
    }
  }
  let running: BetterApp<Bound<Inputs>, Events> | undefined
  function app() {
    if (!running) {
      // Mapping a tuple preserves its order. Each descriptor supplies the feature at that same position.
      const bound = features.map((f) => ("definition" in f ? f.bind(provider, name) : f)) as Bound<Inputs>
      running = start({ ...rest, database: config.database, features: bound })
    }
    return running
  }
  return {
    deployment,
    get api() {
      return app().api
    },
    get db() {
      return app().db
    },
    get subjects() {
      return app().subjects
    },
    get options() {
      return app().options
    },
    get emit() {
      return app().emit
    },
    get $Infer() {
      return app().$Infer
    },
    handler: (request, context) => app().handler(request, context),
    deliverEvents: (options) => app().deliverEvents(options)
  }
}
