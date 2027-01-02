import { useDraftAttachments } from "@better-apps/attachments/react"
import { Button, FieldError } from "@buildkitgg/shadcn"
import { AtSignIcon, PaperclipIcon } from "lucide-react"
import { useRef, useState, type DragEvent, type FormEvent } from "react"
import { flushSync } from "react-dom"
import type { AttachmentTypes } from "../appTypes"
import { attachmentsRepository } from "../repositories"
import { alerts } from "../ui"
import { DraftField } from "./DraftField"
import { DraftFiles } from "./DraftFiles"
import { putBack, textIn } from "./draftText"
import { EmojiButton } from "./EmojiButton"
import { reasonOf } from "./reportRefusal"
import { useDraftEditor, useIsEmpty } from "./useDraftEditor"
import type { MentionTarget } from "./useMentionChoice"

interface CommentFormProps {
  label: string
  placeholder: string
  /** What its button says. */
  action: string
  target: MentionTarget
  /** The comment to change. A new one starts empty. */
  initial?: string
  startsFocused?: boolean
  /** It goes away once it's posted. Until then it keeps its words, and takes no more. */
  closesAfter?: boolean
  /** Posts what was written, and returns the comment's id. */
  post(text: string): Promise<string>
  /** Runs once it's posted, with its files. */
  onDone(): void
  onCancel?: () => void
}

/** Where a comment is written, with people to mention, files and emojis. Files can be dropped on it or pasted. */
export function CommentForm(props: CommentFormProps) {
  const { label, placeholder, action, target, initial = "", startsFocused = false, closesAfter = false } = props
  const { post, onDone, onCancel } = props
  const editor = useDraftEditor({ label, placeholder, initial, startsFocused })
  const isEmpty = useIsEmpty(editor)
  const files = useDraftAttachments<AttachmentTypes>("comments.comment")
  const { data: settings = null } = attachmentsRepository.useAttachmentSettings({ subjectType: "comments.comment" })
  const picker = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [isPosting, setPosting] = useState(false)
  const isNew = initial === ""
  const isWaiting = isPosting || files.busy

  async function submit() {
    if (!editor || isWaiting) {
      return
    }
    const text = textIn(editor.state.doc)
    if (text === "") {
      editor.commands.focus()
      return
    }
    setPosting(true)
    setError(null)
    if (!closesAfter) {
      // The comment shows at once. If the server refuses it, it goes again and its words come back here.
      editor.commands.clearContent(true)
    }
    try {
      const commentId = await post(text)
      await attach(commentId)
      onDone()
    } catch (problem) {
      // Right away, since a form that takes nothing doesn't take the focus either.
      flushSync(() => {
        setError(reasonOf(problem))
        setPosting(false)
      })
      if (!editor.isDestroyed) {
        if (closesAfter) {
          editor.commands.focus()
        } else {
          putBack(editor, text)
        }
      }
    }
    setPosting(false)
  }

  /** Puts the files on a comment that's posted. It stays when that fails, and an alert says why. */
  async function attach(commentId: string) {
    if (files.uploads.length > 0) {
      try {
        await files.attachTo(commentId)
      } catch (problem) {
        alerts.error({ id: "comments", title: "The files weren’t added to your comment", body: reasonOf(problem) })
      }
    }
  }

  /** Adds as many files as a comment takes, and says so when there are more. */
  function add(picked: readonly File[]) {
    const most = settings?.maxFiles ?? Infinity
    const room = most - files.uploads.filter(({ state }) => state !== "error").length
    void files.add(picked.slice(0, room))
    setError(picked.length > room ? `A comment can have up to ${most} files, so the rest weren’t added.` : null)
  }

  function drop(event: DragEvent) {
    if (isNew && event.dataTransfer.files.length > 0) {
      event.preventDefault()
      add([...event.dataTransfer.files])
    }
  }

  function mention() {
    if (editor) {
      const { $from } = editor.state.selection
      const isAfterWord = /\S$/.test($from.parent.textBetween(0, $from.parentOffset))
      editor
        .chain()
        .focus()
        .insertContent({ type: "text", text: isAfterWord ? " @" : "@" })
        .run()
    }
  }

  return (
    // Dropping files on it is only a shortcut. Its button adds them with the keyboard too.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <form
      className="comment-form"
      inert={closesAfter && isPosting}
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        void submit()
      }}
      onDragOver={(event) => isNew && event.preventDefault()}
      onDrop={drop}
    >
      <DraftField
        editor={editor}
        target={target}
        onSubmit={() => void submit()}
        onCancel={onCancel}
        onFiles={(pasted) => isNew && add(pasted)}
      />
      <DraftFiles uploads={files.uploads} maxSize={settings?.maxSize} onRemove={files.remove} />
      {error && <FieldError role="alert">{error}</FieldError>}
      <div className="comment-form-foot">
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Mention someone" onClick={mention}>
          <AtSignIcon />
        </Button>
        {isNew && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Add files"
              onClick={() => picker.current?.click()}
            >
              <PaperclipIcon />
            </Button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              accept={settings?.contentTypes?.join()}
              onChange={({ currentTarget }) => {
                add([...(currentTarget.files ?? [])])
                currentTarget.value = ""
              }}
            />
          </>
        )}
        <EmojiButton editor={editor} />
        <span className="comment-form-actions">
          {onCancel && (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
          {/* aria-disabled rather than disabled, so the button keeps the focus while it works. */}
          <Button type="submit" size="sm" aria-disabled={isEmpty || isWaiting}>
            {action}
          </Button>
        </span>
      </div>
    </form>
  )
}
