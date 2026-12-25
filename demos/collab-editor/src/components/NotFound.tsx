import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"

/** What shows for an address with nothing at it. */
export function NotFound() {
  return (
    <Empty className="whole-screen">
      <EmptyHeader>
        <EmptyTitle>There’s no page here</EmptyTitle>
        <EmptyDescription>Someone may have deleted it, or it’s in a space you’re not in.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button nativeButton={false} render={<Link to="/" />}>
          Go to your pages
        </Button>
      </EmptyContent>
    </Empty>
  )
}
