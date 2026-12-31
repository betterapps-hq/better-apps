import { Button, Popover, PopoverContent, PopoverTrigger } from "@buildkitgg/shadcn"
import type { Editor } from "@tiptap/react"
import { SmileIcon } from "lucide-react"
import { useState, type KeyboardEvent } from "react"
import { draftEmojis, emojiColumns } from "./draftEmojis"

interface EmojiButtonProps {
  editor: Editor | null
}

/** Moves through the emojis with the arrow keys. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: emojiColumns, ArrowUp: -emojiColumns }[event.key]
  if (step !== undefined) {
    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll("button")]
    buttons[buttons.indexOf(event.target as HTMLButtonElement) + step]?.focus()
  }
}

/** Adds an emoji where the caret is. */
export function EmojiButton({ editor }: EmojiButtonProps) {
  const [isOpen, setOpen] = useState(false)
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label="Add an emoji" />}>
        <SmileIcon />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="emoji-picker"
        aria-label="Emojis"
        finalFocus={() => editor?.view.dom}
        onKeyDown={moveFocus}
      >
        {draftEmojis.map(([emoji, name], index) => (
          <button
            key={emoji}
            type="button"
            aria-label={name}
            tabIndex={index === 0 ? 0 : -1}
            onClick={() => {
              setOpen(false)
              editor?.chain().focus().insertContent({ type: "text", text: emoji }).run()
            }}
          >
            {emoji}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  )
}
