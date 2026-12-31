import { Link } from "@tanstack/react-router"
import { When } from "../components/When"
import { whenShort } from "../lib/when"
import { titleOf } from "../pages/page"
import { Face } from "../people/Face"
import { firstNameOf } from "../people/person"
import { useSpace } from "../spaces/useSpace"
import type { MentionSummary } from "./mention"

interface MentionLinkProps {
  mention: MentionSummary
}

/** Somewhere the viewer was mentioned, and a way to the comment. */
export function MentionLink({ mention }: MentionLinkProps) {
  const { people, pages } = useSpace()
  const author = people.find(({ id }) => id === mention.authorId) ?? null
  const page = pages.find(({ id }) => id === mention.pageId)
  return (
    <Link
      to="/pages/$pageId"
      params={{ pageId: mention.pageId }}
      search={{ thread: mention.threadId }}
      className="mention-link"
      data-new={mention.isNew || undefined}
    >
      <Face person={{ userId: mention.authorId, name: author?.name ?? null }} size="sm" />
      <span>
        <span className="visually-hidden">
          {mention.isNew && "New. "}
          {firstNameOf(author ?? { name: null })} wrote{" "}
        </span>
        <q>{mention.text}</q>
        <small>{page ? titleOf(page) : "A deleted page"}</small>
      </span>
      <When at={mention.createdAt} say={whenShort} />
    </Link>
  )
}
