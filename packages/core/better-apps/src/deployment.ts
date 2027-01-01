import type { DatabaseAdapterFactory } from "@better-apps/core"
import type { AppEvents } from "./app-events.js"
import type { BetterApp, CreateBetterAppsOptions } from "./app.js"
import type { BetterAppsFeature } from "./feature.js"
import type { BetterAppsOptions } from "./options.js"
import { getFeatureTables } from "./tables.js"

/** Resource roles shared between features. A role can have several consumers. */
const capabilities = ["storage", "rooms", "hostnames", "subdomains", "webhookKey", "sweep"] as const
export type Capability = (typeof capabilities)[number]

export type DeploymentTarget = {
  project: string
  environment: string
  database: "provider" | "external"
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
  provider: string
  region: string
  account?: string
  resources: readonly PlannedResource[]
}

/** A live plan approved by the caller and the inputs needed to build the same app. */
export type DeploymentRequest = {
  plan: DeploymentPlan
  configPath: string
  migrations: string
  cliPath: string
}

/** Server-side bindings. Each feature package owns the contract of its adapter. */
export type DeploymentProvider = {
  database: DatabaseAdapterFactory
  plan(target: DeploymentTarget): DeploymentPlan
  inspect?(plan: DeploymentPlan): Promise<DeploymentPlan>
  apply?(request: DeploymentRequest): Promise<void>
  /** Optional provider callbacks, such as authenticated Web PubSub events. */
  handle?(request: Request): Promise<Response> | undefined
  binding(key: Exclude<Capability, "sweep" | "subdomains"> | "dns"): unknown
}

/** Describing the feature must never require credentials or a running service. */
export type ManagedFeature<F extends BetterAppsFeature = BetterAppsFeature> = {
  definition: BetterAppsFeature & { id: F["id"] }
  bind(provider: DeploymentProvider): F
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
  database?: DatabaseAdapterFactory
  features: Inputs
}

export type ManagedApp<Inputs extends readonly Input[], Events extends AppEvents> = BetterApp<Bound<Inputs>, Events> & {
  deployment: Deployment
}

function describe(project: string, features: readonly BetterAppsFeature[], external: boolean) {
  if (typeof project !== "string" || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(project) || project.length > 63) {
    throw new Error(
      "Choose an app name of up to 63 lowercase letters, digits and single hyphens, starting with a letter."
    )
  }
  getFeatureTables(features)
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
    database: external ? ("external" as const) : ("provider" as const),
    requirements
  }
}

/** Only accessing the running app binds adapters. Inspection uses the same definitions as schema generation. */
export function managedApp<Inputs extends readonly Input[], Events extends AppEvents>(
  options: ManagedOptions<Inputs, Events>,
  start: (options: CreateBetterAppsOptions<Bound<Inputs>, Events>) => BetterApp<Bound<Inputs>, Events>,
  validateSubjects: (options: CreateBetterAppsOptions) => void
): ManagedApp<Inputs, Events> {
  const { name, provider, features, database, ...rest } = options
  const definitions = features.map((f) => ("definition" in f ? f.definition : f))
  const description = describe(name, definitions, database !== undefined)
  const config = { features: definitions, database: database ?? provider.database }
  validateSubjects({ ...config, identity: options.identity, subjects: options.subjects })
  const deployment: Deployment = {
    config,
    ...(provider.apply ? { apply: provider.apply.bind(provider) } : {}),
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
      return provider.plan({ ...description, environment })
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
      const bound = features.map((f) => ("definition" in f ? f.bind(provider) : f)) as Bound<Inputs>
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
    handler: (request, context) => {
      const runningApp = app()
      return provider.handle?.(request) ?? runningApp.handler(request, context)
    },
    deliverEvents: (options) => app().deliverEvents(options)
  }
}
