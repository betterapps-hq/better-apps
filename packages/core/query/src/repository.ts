import type { CommandOperation, MutationOperation, QueryOperation } from "./operations"
import type { PageOperation } from "./pages"
import { forget, refresh } from "./session"

export type Endpoint =
  | CommandOperation<never, unknown>
  | MutationOperation<never, unknown>
  | QueryOperation<never, unknown>
  | PageOperation<never, unknown>
export type Endpoints = Record<string, Endpoint>
export type RepositoryDefinition<T extends Endpoints> = { feature: string; endpoints: T }

export interface FeatureRepository<T extends Endpoints> extends RepositoryDefinition<T> {
  refresh(client: object): Promise<void>
  reset(client: object): void
}

/** A repository is stateless. Each call uses the cache belonging to its viewer. */
export function createRepository<T extends Endpoints>({
  feature,
  endpoints
}: RepositoryDefinition<T>): FeatureRepository<T> {
  return {
    feature,
    endpoints,
    refresh: (client: object) => refresh(client, [[feature]]),
    reset: (client: object) => forget(client, feature)
  }
}
