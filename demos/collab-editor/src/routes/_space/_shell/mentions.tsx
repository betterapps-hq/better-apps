import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@buildkitgg/shadcn"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { useEffect } from "react"
import { MentionLink } from "../../../mentions/MentionLink"
import { markMentionsSeen } from "../../../spaces/spaces.functions"
import { useSpace } from "../../../spaces/useSpace"

export const Route = createFileRoute("/_space/_shell/mentions")({
  head: () => ({ meta: [{ title: "Mentions | Better Pages" }] }),
  component: MentionsScreen
})

/** Everywhere the viewer was mentioned. The new ones stay marked until they leave. */
function MentionsScreen() {
  const { mentions } = useSpace()
  const router = useRouter()
  const newest = mentions[0]?.id
  useEffect(() => {
    if (newest) {
      void markMentionsSeen()
    }
    return () => void router.invalidate()
  }, [newest, router])

  return (
    <div className="screen">
      <header className="screen-header">
        <h1 className="title">Mentions</h1>
      </header>
      {mentions.length > 0 ? (
        <ul className="card mentions all-mentions">
          {mentions.map((mention) => (
            <li key={mention.id}>
              <MentionLink mention={mention} />
            </li>
          ))}
        </ul>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nobody has mentioned you yet</EmptyTitle>
            <EmptyDescription>When someone types @ and your name in a comment, it shows up here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  )
}
