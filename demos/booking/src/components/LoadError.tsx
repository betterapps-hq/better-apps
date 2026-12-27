import { Button } from "@buildkitgg/shadcn"

/** Something a page loads, as the features' hooks have it. */
interface Loaded {
  /** Why it didn't load, or `null`. */
  error: Error | null
  refresh: () => Promise<unknown>
}

interface LoadErrorProps {
  /** All that belongs in this place. Only what didn't load is tried again. */
  of: Loaded | readonly Loaded[]
}

/** What shows where something didn't load, and nothing when all of it did. */
export function LoadError({ of }: LoadErrorProps) {
  const failed = [of].flat().filter(({ error }) => error !== null)
  const [first] = failed
  if (!first) {
    return null
  }
  return (
    <div className="stack gap-3" role="alert">
      <p>{first.error?.message}</p>
      <div>
        <Button
          variant="outline"
          onClick={() => {
            for (const { refresh } of failed) {
              refresh().catch(() => undefined)
            }
          }}
        >
          Try again
        </Button>
      </div>
    </div>
  )
}
