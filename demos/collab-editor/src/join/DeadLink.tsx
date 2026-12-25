import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"

/** What an invite link shows once it stopped working, or when part of it is missing. */
export function DeadLink() {
  return (
    <Empty className="whole-screen">
      <EmptyHeader>
        <EmptyTitle>This link doesn’t work</EmptyTitle>
        <EmptyDescription>It has expired or isn’t complete. Ask whoever sent it for a new one.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button nativeButton={false} render={<Link to="/" />}>
          Go to Better Pages
        </Button>
      </EmptyContent>
    </Empty>
  )
}
