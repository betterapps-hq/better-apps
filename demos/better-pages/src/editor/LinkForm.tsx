import { Input } from "@buildkitgg/shadcn"
import type { Editor } from "@tiptap/react"
import { useEffect, useRef, type FormEvent } from "react"

interface LinkFormProps {
  editor: Editor
  /** The address the selected words link to now, or an empty text. */
  address: string
  onDone(): void
}

/** Accepts an address without its beginning, as people type them: a site's, or someone's email. */
function wholeAddress(typed: string): string {
  if (/^(?:https?:|mailto:|tel:|\/|#)/i.test(typed)) {
    return typed
  }
  return /^[^\s/@]+@[^\s/@]+$/.test(typed) ? `mailto:${typed}` : `https://${typed}`
}

/** Asks where the selected words should link to. */
export function LinkForm({ editor, address, onDone }: LinkFormProps) {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])

  const save = (event: FormEvent) => {
    event.preventDefault()
    const typed = field.current?.value.trim() ?? ""
    const chain = editor.chain().focus().extendMarkRange("link")
    if (typed === "") {
      chain.unsetLink().run()
    } else {
      chain.setLink({ href: wholeAddress(typed) }).run()
    }
    onDone()
  }

  return (
    <form className="link-form" onSubmit={save}>
      <Input
        ref={field}
        type="text"
        inputMode="url"
        aria-label="Link address"
        placeholder="Paste a link"
        defaultValue={address}
        onKeyDown={({ key }) => key === "Escape" && onDone()}
      />
      <button type="submit" className="format-button">
        Save link
      </button>
    </form>
  )
}
