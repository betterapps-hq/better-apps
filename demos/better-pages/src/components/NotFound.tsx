import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { ButtonLink } from "./ButtonLink"

/** What shows for an address with nothing at it. */
export function NotFound() {
  return (
    <Empty className="whole-screen">
      <EmptyHeader>
        <EmptyTitle>There’s no page here</EmptyTitle>
        <EmptyDescription>Someone may have deleted it, or it’s in a space you’re not in.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <ButtonLink to="/">Go to your pages</ButtonLink>
      </EmptyContent>
    </Empty>
  )
}
