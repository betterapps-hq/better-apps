import { Skeleton } from "@buildkitgg/shadcn"

/** Holds a page's place while what it's about loads. */
export function PageSkeleton() {
  return (
    <output className="stack gap-3" aria-label="Loading">
      <Skeleton style={{ height: 180 }} />
      <Skeleton style={{ height: 180 }} />
    </output>
  )
}
