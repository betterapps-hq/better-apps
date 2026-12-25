import { Button } from "@buildkitgg/shadcn"

interface LoadErrorProps {
  /** Why it didn't load. */
  error: Error | null
  onRetry: () => Promise<unknown>
}

/** What shows where something didn't load. */
export function LoadError({ error, onRetry }: LoadErrorProps) {
  return (
    <div className="stack gap-3" role="alert">
      <p>{error?.message ?? "This didn’t load."}</p>
      <div>
        <Button variant="outline" onClick={() => void onRetry().catch(() => undefined)}>
          Try again
        </Button>
      </div>
    </div>
  )
}
