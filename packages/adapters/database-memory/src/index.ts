import { createAdapterFactory, type DatabaseAdapterFactory, type DatabaseLimits } from "@better-apps/core/db/adapter"
import { createDriver } from "./driver.js"
/** Creates isolated, process-local storage for each database opened with the factory. */
export function memoryAdapter(
  options: { limits?: DatabaseLimits; generateId?: () => string } = {}
): DatabaseAdapterFactory {
  return ({ schema }) =>
    createAdapterFactory(
      {
        id: "memory",
        options: {},
        getLimits: () => options.limits ?? {},
        generateId: options.generateId ?? (() => crypto.randomUUID()),
        supportsArrays: true,
        supportsJSON: true
      },
      createDriver(schema)
    )({ schema })
}
