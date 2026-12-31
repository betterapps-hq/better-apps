import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { Link, useParams } from "@tanstack/react-router"

/** What shows for an address with nothing at it. On a booking page, it leads back to what people can book. */
export function NotFound() {
  const { org } = useParams({ strict: false })
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>There’s nothing here</EmptyTitle>
        <EmptyDescription>
          {org === undefined
            ? "The page may have moved, or the link may be wrong."
            : "It may be over, or only open from the link in your email."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button
          variant="outline"
          nativeButton={false}
          render={org === undefined ? <Link to="/" /> : <Link to="/book/$org" params={{ org }} />}
        >
          {org === undefined ? "Go to your calendar" : "See what you can book"}
        </Button>
      </EmptyContent>
    </Empty>
  )
}
