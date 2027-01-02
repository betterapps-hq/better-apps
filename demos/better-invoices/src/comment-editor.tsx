import {
  Avatar,
  AvatarFallback,
  Button,
  FieldError,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@buildkitgg/shadcn"
import { Node, type Editor } from "@tiptap/core"
import { Placeholder } from "@tiptap/extensions"
import { EditorContent, useEditor, useEditorState } from "@tiptap/react"
import { StarterKit } from "@tiptap/starter-kit"
import {
  AtSignIcon,
  BoldIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  SmileIcon,
  StrikethroughIcon,
  TextQuoteIcon
} from "lucide-react"
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type ComponentType,
  type KeyboardEvent,
  type ReactElement
} from "react"
import { initials } from "./app-shell"
import { commentsRepository } from "./repositories"
import { trimmed, type RichText } from "./rich-text"

// Names of the people picked from suggestions on this page. A new comment's mentions show before the server names them.
const pickedNames = new Map<string, string>()

/** The name of someone picked from suggestions on this page, if they were. */
export function pickedName(userId: string): string | undefined {
  return pickedNames.get(userId)
}

/** Someone mentioned. The editor shows their name, and only their id is posted. */
const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes: () => ({
    id: {
      parseHTML: (element: HTMLElement) => element.dataset.mention,
      renderHTML: ({ id }: { id: string }) => ({ "data-mention": id })
    }
  }),
  parseHTML: () => [{ tag: "span[data-mention]" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "span",
    { ...HTMLAttributes, class: "mention" },
    `@${pickedName(node.attrs.id as string) ?? "Former user"}`
  ],
  renderText: ({ node }) => `@${pickedName(node.attrs.id as string) ?? "Former user"}`
})

/** Whether something is an address the server takes: a page's or an email's. Some browsers let a space into one. */
const isAddress = (address: string) => /^(?:https?|mailto):\S+$/i.test(address) && URL.canParse(address)

/** Accepts an address without its beginning, as people type them. */
function wholeAddress(typed: string) {
  if (/^(?:https?:|mailto:)/i.test(typed)) {
    return typed
  }
  return /^[^\s/@]+@[^\s/@]+$/.test(typed) ? `mailto:${typed}` : `https://${typed}`
}

const extensionsFor = (placeholder: string) => [
  StarterKit.configure({
    heading: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    underline: false,
    trailingNode: false,
    dropcursor: false,
    gapcursor: false,
    link: {
      openOnClick: false,
      defaultProtocol: "https",
      isAllowedUri: (address) => isAddress(address ?? "")
    }
  }),
  Mention,
  Placeholder.configure({ placeholder })
]

interface CommentEditorOptions {
  id: string
  /** What the box is for, for people who can't see it. */
  label: string
  placeholder?: string | undefined
  /** What it starts with, such as a comment being edited, and the names of those it mentions. */
  initial?: { body: RichText; names: ReadonlyMap<string, string> } | undefined
  /** Whether it takes focus as soon as it's there, such as when a button opens it. */
  startsFocused?: boolean | undefined
  /** The ids of what describes it, such as an error. */
  describedBy?: string | undefined
  isInvalid?: boolean | undefined
}

/** An editor for a comment. `null` until the browser has one. */
export function useCommentEditor(options: CommentEditorOptions): Editor | null {
  const { id, label, placeholder = "", startsFocused = false, describedBy, isInvalid = false } = options
  const [{ extensions, content }] = useState(() => {
    for (const [userId, name] of options.initial?.names ?? []) {
      pickedNames.set(userId, name)
    }
    return { extensions: extensionsFor(placeholder), content: options.initial?.body ?? null }
  })
  return useEditor({
    extensions,
    content,
    autofocus: startsFocused ? "end" : false,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        id,
        class: "comment-body",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        ...(isInvalid ? { "aria-invalid": "true" } : {})
      }
    }
  })
}

/** Whether nothing has been written. */
export const useIsEmpty = (editor: Editor | null) =>
  useEditorState({ editor, selector: ({ editor: now }) => !now || isEmptyNow(now) }) ?? true

/** Whether nothing is written right now, for when the last render may be out of date. */
export const isEmptyNow = (editor: Editor) => editor.getText().trim() === ""

/** What was written, ready to post. */
export const bodyIn = (editor: Editor): RichText => trimmed(editor.getJSON() as RichText)

/** The `@query` being typed just before the caret, and where the caret is in the editor, if there's one. */
function queryIn(editor: Editor) {
  const { $from, empty } = editor.state.selection
  if (!empty || !editor.isFocused) {
    return null
  }
  // Whatever isn't text, such as someone mentioned, counts as one character.
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼")
  const match = /(?:^|[\s￼])@([\p{L}\p{N}._-]{0,30})$/u.exec(before)
  if (!match) {
    return null
  }
  const from = $from.pos - match[1]!.length - 1
  const at = editor.view.coordsAtPos(from)
  const box = editor.view.dom.getBoundingClientRect()
  return {
    from,
    term: match[1]!,
    left: at.left - box.left,
    top: at.top - box.top,
    bottom: at.bottom - box.top,
    /** Whether the suggestions have too little room below. */
    isLow: window.innerHeight - at.bottom < 240
  }
}

type Person = { id: string; name: string }

export type MentionTarget = Parameters<typeof commentsRepository.views.useSuggestMentions>[0]

interface EditorFieldProps {
  editor: Editor | null
  /** Whether what's typed can mention people, which someone without an account can't. */
  mentions: boolean
  /** The thread being replied to, or the subject a new thread starts on, which decides who can be mentioned. */
  target: MentionTarget
  /** Called on Ctrl+Enter or ⌘+Enter. */
  onSubmitShortcut(): void
  /** Called on Escape while no suggestions are open, such as to stop editing. */
  onCancel?: (() => void) | undefined
  /** Takes files pasted into the text, such as a screenshot. */
  onPasteFiles?: ((files: File[]) => void) | undefined
}

/**
 * Where a comment is written. It suggests people to mention after `@`: arrow keys move through the suggestions, Enter
 * or Tab picks one, and Escape closes them. A live region reads out the suggestion that Enter would pick.
 */
export function EditorField(props: EditorFieldProps) {
  const { editor, mentions, target, onSubmitShortcut, onCancel, onPasteFiles } = props
  const { search } = commentsRepository.views.useSuggestMentions(target)
  const typed = useEditorState({ editor, selector: ({ editor: now }) => (now && mentions ? queryIn(now) : null) })
  const [found, setFound] = useState<readonly Person[]>([])
  const [active, setActive] = useState(0)
  // Where the suggestions were closed, so they stay closed there.
  const [closedAt, setClosedAt] = useState<number | null>(null)
  const latest = useRef(0)
  const query = typed && typed.from !== closedAt ? typed : null
  const term = query?.term ?? null
  // Suggestions for an earlier query stay until the new ones arrive, so the list doesn't flicker while typing.
  const suggestions = query ? found : []
  const current = suggestions[Math.min(active, suggestions.length - 1)]

  useEffect(() => {
    // Only the newest search's answer shows, so a slow one never replaces a newer one.
    const run = ++latest.current
    if (term === null) {
      return
    }
    void search(term).then((people) => {
      if (run === latest.current) {
        setFound(people.map(({ id, name }) => ({ id, name: name ?? "Unnamed" })))
        setActive(0)
      }
    })
  }, [term, search])

  function pick(person: Person) {
    if (!editor || !query) {
      return
    }
    pickedNames.set(person.id, person.name)
    editor
      .chain()
      .focus()
      .insertContentAt({ from: query.from, to: editor.state.selection.from }, [
        { type: "mention", attrs: { id: person.id } },
        { type: "text", text: " " }
      ])
      .run()
  }

  /** What a key does here instead of in the text, if anything. */
  function actionOf(event: KeyboardEvent) {
    if (current) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
      if (step) {
        return () => setActive((index) => (index + step + suggestions.length) % suggestions.length)
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.ctrlKey && !event.metaKey)) {
        return () => pick(current)
      }
      if (event.key === "Escape") {
        return () => setClosedAt(query?.from ?? null)
      }
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      return onSubmitShortcut
    }
    return event.key === "Escape" ? onCancel : undefined
  }

  function handleKeyDown(event: KeyboardEvent) {
    // Enter and the arrow keys belong to an input method while it's composing.
    const act = event.nativeEvent.isComposing ? undefined : actionOf(event)
    if (act) {
      event.preventDefault()
      event.stopPropagation()
      act()
    }
  }

  function handlePaste(event: ClipboardEvent) {
    const { files, types } = event.clipboardData
    // Text copied from a document or a sheet can come with a picture of itself, and the text is what's meant.
    if (onPasteFiles && files.length > 0 && !types.includes("text/plain")) {
      event.preventDefault()
      event.stopPropagation()
      onPasteFiles([...files])
    }
  }

  return (
    <div className="editor-field" onKeyDownCapture={handleKeyDown} onPasteCapture={handlePaste}>
      <EditorContent editor={editor} />
      <output className="visually-hidden">
        {current
          ? `${current.name}, ${suggestions.indexOf(current) + 1} of ${suggestions.length}. Enter picks, arrow keys move.`
          : ""}
      </output>
      {query && suggestions.length > 0 && (
        <ul
          className="mention-list"
          aria-label="People to mention"
          data-above={query.isLow || undefined}
          style={{ left: query.left, top: query.isLow ? query.top : query.bottom }}
        >
          {suggestions.map((person, index) => (
            <li key={person.id}>
              <button
                type="button"
                tabIndex={-1}
                className="mention-option"
                aria-current={person === current ? "true" : undefined}
                // Picking happens before the editor loses focus, so the suggestions are still there.
                onMouseDown={(event) => {
                  event.preventDefault()
                  pick(person)
                }}
                onMouseEnter={() => setActive(index)}
              >
                <Avatar size="sm">
                  <AvatarFallback>{initials(person.name)}</AvatarFallback>
                </Avatar>
                <span>{person.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A button's name on hover, with the keys that do the same. */
function Hint({ label, keys, children }: { label: string; keys?: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent>
        {label}
        {keys && <kbd>{keys}</kbd>}
      </TooltipContent>
    </Tooltip>
  )
}

interface Format {
  /** What the editor calls it. */
  name: string
  label: string
  keys: string
  Icon: ComponentType
  toggle(editor: Editor): boolean
}

const looks: Format[] = [
  {
    name: "bold",
    label: "Bold",
    keys: "Ctrl B",
    Icon: BoldIcon,
    toggle: (editor) => editor.chain().focus().toggleBold().run()
  },
  {
    name: "italic",
    label: "Italic",
    keys: "Ctrl I",
    Icon: ItalicIcon,
    toggle: (editor) => editor.chain().focus().toggleItalic().run()
  },
  {
    name: "strike",
    label: "Strikethrough",
    keys: "Ctrl Shift S",
    Icon: StrikethroughIcon,
    toggle: (editor) => editor.chain().focus().toggleStrike().run()
  }
]

const layouts: Format[] = [
  {
    name: "bulletList",
    label: "Bulleted list",
    keys: "Ctrl Shift 8",
    Icon: ListIcon,
    toggle: (editor) => editor.chain().focus().toggleBulletList().run()
  },
  {
    name: "orderedList",
    label: "Numbered list",
    keys: "Ctrl Shift 7",
    Icon: ListOrderedIcon,
    toggle: (editor) => editor.chain().focus().toggleOrderedList().run()
  },
  {
    name: "blockquote",
    label: "Quote",
    keys: "Ctrl Shift B",
    Icon: TextQuoteIcon,
    toggle: (editor) => editor.chain().focus().toggleBlockquote().run()
  }
]

function FormatGroup({ editor, label, formats }: { editor: Editor | null; label: string; formats: Format[] }) {
  const on = useEditorState({
    editor,
    selector: ({ editor: now }) => formats.filter(({ name }) => now?.isActive(name)).map(({ name }) => name)
  })
  return (
    <ToggleGroup multiple size="sm" value={on ?? []} aria-label={label}>
      {formats.map(({ name, label: format, keys, Icon, toggle }) => (
        <Hint key={name} label={format} keys={keys}>
          <ToggleGroupItem value={name} aria-label={format} onClick={() => editor && toggle(editor)}>
            <Icon />
          </ToggleGroupItem>
        </Hint>
      ))}
    </ToggleGroup>
  )
}

/** Links the selected words, or adds an address as a link when there are none. */
function LinkButton({ editor }: { editor: Editor | null }) {
  const [isOpen, setOpen] = useState(false)
  const [isInvalid, setInvalid] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const address = useEditorState({
    editor,
    selector: ({ editor: now }) => (now?.getAttributes("link").href as string | undefined) ?? ""
  })

  function save() {
    const typed = field.current?.value.trim() ?? ""
    const href = wholeAddress(typed)
    if (typed !== "" && !isAddress(href)) {
      setInvalid(true)
      field.current?.focus()
      return
    }
    setOpen(false)
    if (!editor) {
      return
    }
    const chain = editor.chain().focus().extendMarkRange("link")
    if (typed === "") {
      chain.unsetLink().run()
    } else if (editor.state.selection.empty && !address) {
      const link = { type: "link", attrs: { href } }
      chain
        .insertContent({ type: "text", text: typed, marks: [link] })
        .unsetMark("link")
        .run()
    } else {
      chain
        .setLink({ href })
        .command(({ tr, commands }) => commands.setTextSelection(tr.selection.to))
        // What's typed next goes after the link, not in it.
        .unsetMark("link")
        .run()
    }
  }

  return (
    <Popover
      open={isOpen}
      onOpenChange={(open) => {
        setOpen(open)
        setInvalid(false)
      }}
    >
      <Hint label="Link">
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Link"
              data-pressed={address ? "" : undefined}
            />
          }
        >
          <LinkIcon />
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="start" className="link-form" initialFocus={field} finalFocus={() => editor?.view.dom}>
        <label htmlFor={id}>Link address</label>
        <div>
          <Input
            ref={field}
            id={id}
            type="text"
            inputMode="url"
            autoComplete="off"
            placeholder="example.com"
            defaultValue={address ?? ""}
            aria-invalid={isInvalid || undefined}
            aria-describedby={isInvalid ? `${id}-problem` : undefined}
            onChange={() => setInvalid(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                save()
              }
            }}
          />
          <Button type="button" size="sm" onClick={save}>
            {address ? "Save" : "Add"}
          </Button>
        </div>
        {isInvalid && <FieldError id={`${id}-problem`}>Enter a web or email address, such as example.com.</FieldError>}
      </PopoverContent>
    </Popover>
  )
}

/** How a comment's words can look. */
export function FormatBar({ editor }: { editor: Editor | null }) {
  return (
    <div className="format-bar" role="toolbar" aria-label="Formatting">
      <FormatGroup editor={editor} label="Text style" formats={looks} />
      <LinkButton editor={editor} />
      <FormatGroup editor={editor} label="Lists and quotes" formats={layouts} />
    </div>
  )
}

const emojis = [
  ["👍", "Thumbs up"],
  ["👎", "Thumbs down"],
  ["👏", "Clapping"],
  ["🙌", "Raised hands"],
  ["🙏", "Thank you"],
  ["🤝", "Handshake"],
  ["💪", "Strong arm"],
  ["👀", "Looking"],
  ["🙂", "Smile"],
  ["😄", "Big smile"],
  ["😂", "Tears of joy"],
  ["😉", "Wink"],
  ["😅", "Relieved"],
  ["🤔", "Thinking"],
  ["😬", "Grimace"],
  ["😢", "Sad"],
  ["🎉", "Celebrate"],
  ["🚀", "Rocket"],
  ["🔥", "Fire"],
  ["❤️", "Heart"],
  ["⭐", "Star"],
  ["✅", "Done"],
  ["❌", "Cross"],
  ["⚠️", "Warning"],
  ["💰", "Money"],
  ["💳", "Card"],
  ["🧾", "Receipt"],
  ["📎", "Paperclip"],
  ["📅", "Calendar"],
  ["⏰", "Clock"],
  ["📞", "Phone"],
  ["✉️", "Letter"]
] as const

const emojiColumns = 8

/** Moves through the emoji with the arrow keys. */
function moveThroughEmoji(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: emojiColumns, ArrowUp: -emojiColumns }[event.key]
  if (step === undefined) {
    return
  }
  event.preventDefault()
  const buttons = [...event.currentTarget.querySelectorAll("button")]
  buttons[buttons.indexOf(event.target as HTMLButtonElement) + step]?.focus()
}

/** Adds an emoji where the caret is. */
export function EmojiButton({ editor }: { editor: Editor | null }) {
  const [isOpen, setOpen] = useState(false)
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <Hint label="Emoji">
        <PopoverTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label="Add an emoji" />}>
          <SmileIcon />
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        align="start"
        className="emoji-picker"
        aria-label="Emoji"
        finalFocus={() => editor?.view.dom}
        onKeyDown={moveThroughEmoji}
      >
        {emojis.map(([emoji, name], index) => (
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

/** Starts a mention where the caret is, for anyone who doesn't know to type `@`. */
export function MentionButton({ editor }: { editor: Editor | null }) {
  function start() {
    if (!editor) {
      return
    }
    const { $from } = editor.state.selection
    const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset)
    const text = before === "" || /\s/.test(before) ? "@" : " @"
    editor.chain().focus().insertContent({ type: "text", text }).run()
  }
  return (
    <Hint label="Mention someone">
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Mention someone" onClick={start}>
        <AtSignIcon />
      </Button>
    </Hint>
  )
}
