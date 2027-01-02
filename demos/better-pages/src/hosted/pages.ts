import { createHmac } from "node:crypto"
import { roomHost } from "@better-apps/collaboration"
import { createBetterApps, type DeploymentProvider } from "better-apps"
import type { identity } from "../server/app.server.ts"
import { managedFeatures, createSubjects } from "../server/features.ts"
import type { FeatureOptions } from "../server/features.ts"

type Runtime = Pick<FeatureOptions, "url" | "rooms" | "spacesOf"> & { identity: typeof identity; secret: string }

/** The CLI only needs the declarations. The server supplies the database-backed rooms and the signed-in actor. */
export function pages(provider: DeploymentProvider, runtime?: Runtime) {
  const spacesOf = runtime?.spacesOf ?? (async (ids: readonly string[]) => ids.map(() => null))
  return createBetterApps({
    name: "better-pages",
    provider,
    identity: runtime?.identity ?? { getActor: async () => null, getActorsFor: async () => [] },
    subjects: createSubjects({ spacesOf }),
    features: managedFeatures({
      spacesOf,
      url: runtime?.url ?? new URL("https://pages.example"),
      rooms:
        runtime?.rooms ??
        roomHost({
          origin: "https://pages.example",
          secret: "only-for-generating-the-schema-0000",
          deployment: "better-pages"
        }),
      secret: runtime
        ? createHmac("sha256", runtime.secret).update("better-pages/attachments").digest("hex")
        : "only-for-generating-the-schema-0000"
    })
  })
}
