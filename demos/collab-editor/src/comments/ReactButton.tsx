import { useSubjectReactions } from "@better-apps/reactions/react"
import { Button, Popover, PopoverContent, PopoverTrigger } from "@buildkitgg/shadcn"
import { SmilePlusIcon } from "lucide-react"
import { useState } from "react"
import type { ReactionTypes } from "../appTypes"
import { commentSubject, reactionEmojis, type Emoji } from "./reactionEmojis"

interface ReactButtonProps {
  commentId: string
  onReact(): void
}

/** Picks a reaction. Everyone has one for each comment, so it's gone until they take theirs back. */
export function ReactButton({ commentId, onReact }: ReactButtonProps) {
  const { reactions, state, toggle } = useSubjectReactions<ReactionTypes>(commentSubject(commentId))
  const [isOpen, setOpen] = useState(false)
  if (state !== "ready" || reactions.some(({ reacted }) => reacted)) {
    return null
  }

  async function react(emoji: Emoji) {
    setOpen(false)
    await toggle(emoji)
    onReact()
    // The button goes once it's used, so the focus moves to what undoes it.
    document.querySelector<HTMLElement>(`[data-reactions="${commentId}"] [aria-pressed="true"]`)?.focus()
  }

  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Add a reaction" />}>
        <SmilePlusIcon />
      </PopoverTrigger>
      <PopoverContent align="end" className="reaction-picker" aria-label="Reactions">
        {reactionEmojis.map(({ emoji, name }) => (
          <button key={emoji} type="button" aria-label={name} title={name} onClick={() => void react(emoji)}>
            {emoji}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  )
}
