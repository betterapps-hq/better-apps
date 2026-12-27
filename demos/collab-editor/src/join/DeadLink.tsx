import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { ButtonLink } from "../components/ButtonLink"

/** What an invite link shows once it stopped working, or when part of it is missing. */
export function DeadLink() {
  return (
    <Empty className="whole-screen">
      <EmptyHeader>
        <EmptyTitle>This link doesn’t work</EmptyTitle>
        <EmptyDescription>It has expired or isn’t complete. Ask whoever sent it for a new one.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <ButtonLink to="/">Go to Better Pages</ButtonLink>
      </EmptyContent>
    </Empty>
  )
}
