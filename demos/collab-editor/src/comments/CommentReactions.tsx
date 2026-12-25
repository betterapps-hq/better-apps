import { useReactors } from "@better-apps/reactions/react"
import { FieldError, Tooltip, TooltipContent, TooltipTrigger } from "@buildkitgg/shadcn"
import type { ReactionTypes } from "../appTypes"
import { listNames } from "../people/listNames"
import { commentSubject, reactionEmojis, type CommentReactionsState, type Emoji } from "./reactionEmojis"

interface CommentReactionsProps {
  commentId: string
  reactions: CommentReactionsState
  canReact: boolean
  onReact(): void
}

/**
 * The reactions people gave a comment. A press on the viewer's own takes it back. Once they have one, the others only
 * say who they're from.
 */
export function CommentReactions({ commentId, reactions: state, canReact, onReact }: CommentReactionsProps) {
  const { reactions, writeError, toggle, isPending } = state
  const used = reactionEmojis.flatMap(({ emoji, name }) => {
    const reaction = reactions.find((each) => each.emoji === emoji)
    return reaction && reaction.count > 0 ? [{ name, ...reaction, emoji }] : []
  })
  const hasReacted = used.some(({ reacted }) => reacted)
  if (used.length === 0 && !writeError) {
    return null
  }

  async function react(emoji: Emoji) {
    await toggle(emoji)
    onReact()
  }

  return (
    <fieldset className="reactions" aria-label="Reactions" data-reactions={commentId}>
      {used.map(({ emoji, name, count, reacted }) => {
        const isFixed = !canReact || (hasReacted && !reacted) || isPending(emoji)
        return (
          <Tooltip key={emoji}>
            <TooltipTrigger
              render={
                // Still a button when it does nothing, so the keyboard gets to who it's from.
                <button
                  type="button"
                  className="reaction"
                  aria-pressed={reacted}
                  aria-disabled={isFixed}
                  aria-label={`${name}, ${count} ${count === 1 ? "person" : "people"}`}
                  onClick={() => !isFixed && void react(emoji)}
                />
              }
            >
              <span aria-hidden="true">{emoji}</span>
              <span aria-hidden="true">{count}</span>
            </TooltipTrigger>
            <TooltipContent>
              <Reactors commentId={commentId} emoji={emoji} />
            </TooltipContent>
          </Tooltip>
        )
      })}
      {writeError && <FieldError role="alert">{writeError.message}</FieldError>}
    </fieldset>
  )
}

interface ReactorsProps {
  commentId: string
  emoji: Emoji
}

/** Who a reaction is from, loaded when its tooltip opens. */
function Reactors({ commentId, emoji }: ReactorsProps) {
  const { userIds, users, state } = useReactors<ReactionTypes>(commentSubject(commentId), emoji)
  if (state === "error") {
    return "Couldn’t load who it’s from"
  }
  return userIds.length === 0
    ? "Loading…"
    : listNames(
        userIds.map((id) => users[id] ?? { name: null }),
        6
      )
}
