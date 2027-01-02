import { type Subject, type ThreadOf, type Viewer } from "@better-apps/comments/react"
import type { DraftHandoff } from "@better-apps/uploadcn/react"
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Field,
  FieldLabel,
  Input,
  toast
} from "@buildkitgg/shadcn"
import { Link, useLocation } from "@tanstack/react-router"
import { BetterAppsClientError } from "better-apps/client"
import {
  CheckIcon,
  ChevronDownIcon,
  EllipsisIcon,
  GlobeIcon,
  LockIcon,
  PencilIcon,
  ReplyIcon,
  RotateCcwIcon,
  Trash2Icon,
  UserIcon
} from "lucide-react"
import { createContext, use, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import { initials } from "./app-shell"
import type { CommentTypes } from "./app-types"
import { bodyOf, CommentBody, textOf, type CommentRecord } from "./comment-body"
import {
  bodyIn,
  EditorField,
  EmojiButton,
  FormatBar,
  isEmptyNow,
  type MentionTarget,
  MentionButton,
  pickedName,
  useCommentEditor,
  useIsEmpty
} from "./comment-editor"
import { CommentReactions, RemoveReactionsMenu } from "./comment-reactions"
import { formatDay, formatTime, plural } from "./format"
import { AttachButton, CommentFileList, CommentForm, DraftFiles, useCommentFiles } from "./invoice-files"
import { commentsRepository } from "./repositories"
import { contentOf, mentionedIn, type NameOf, type RichText } from "./rich-text"
import { Stop, type StopProps } from "./stop"
import { alerts, modals } from "./ui"
import { useTeamMember, useViewer } from "./viewer"

const {
  useCreateThread,
  useReply,
  useEditComment,
  useDeleteComment,
  useResolveThread,
  useReopenThread,
  useDeleteThread
} = commentsRepository

export type Thread = ThreadOf<CommentTypes>

/** Where alerts about comments show, above the comment box. */
const alertRegion = "comments"

/** Shows why a write failed until it's dismissed or the next write succeeds. */
function reportError(title: string, error: unknown) {
  alerts.error(
    { id: "comment-write", title, body: error instanceof Error ? error.message : "Try again in a moment." },
    alertRegion
  )
}

function done(title: string) {
  alerts.dismiss("comment-write", alertRegion)
  toast.add({ title, timeout: 4000 })
}

/** Attaches a posted comment's files. The comment stays when they can't be attached, and the alert says why. */
async function attachTo(picked: DraftHandoff, commentId: string) {
  try {
    await picked.attachTo(commentId)
  } catch (error) {
    reportError("The files couldn’t be attached", error)
  }
}

interface InvoiceComments {
  subject: Subject<CommentTypes["subjectType"]>
  /** Who's reading the comments, and what they can do with them. `null` until the comments load. */
  commenter: Viewer | null
  /** The resolved threads someone has opened, which are one line until then. */
  opened: ReadonlySet<string>
  setOpened(threadId: string, isOpened: boolean): void
  /** Goes to a thread on the timeline and moves focus to it. */
  showThread(threadId: string): void
}

const Context = createContext<InvoiceComments | null>(null)

export function useInvoiceComments() {
  const context = use(Context)
  if (!context) {
    throw new Error("Invoice comments need an InvoiceCommentsProvider.")
  }
  return context
}

interface ProviderProps {
  subject: Subject<CommentTypes["subjectType"]>
  children: ReactNode
}

/** What the approval beside the invoice and the timeline below it share about its comments. */
export function InvoiceCommentsProvider({ subject, children }: ProviderProps) {
  const [opened, setAllOpened] = useState<ReadonlySet<string>>(new Set())
  const { viewer: commenter } = commentsRepository.views.useThreads(subject)

  function setOpened(threadId: string, isOpened: boolean) {
    setAllOpened((ids) => new Set(isOpened ? [...ids, threadId] : [...ids].filter((id) => id !== threadId)))
  }

  const value: InvoiceComments = {
    subject,
    commenter,
    opened,
    setOpened,
    showThread(threadId) {
      setOpened(threadId, true)
      requestAnimationFrame(() => {
        const element = document.getElementById(`thread-${threadId}`)
        element?.scrollIntoView({
          block: "center",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
        })
        element?.focus({ preventScroll: true })
      })
    }
  }
  return <Context value={value}>{children}</Context>
}

/**
 * What a thread says first, as a link to it on the timeline, for where that's further down the page. Nothing while
 * the thread isn't there.
 */
export function CommentQuote({ threadId }: { threadId: string }) {
  const { subject, showThread } = useInvoiceComments()
  const isThere = commentsRepository.views.useThreads(subject).threads.some(({ id }) => id === threadId)
  return isThere ? <ThreadQuote threadId={threadId} onShow={() => showThread(threadId)} /> : null
}

function ThreadQuote({ threadId, onShow }: { threadId: string; onShow(): void }) {
  const [first] = commentsRepository.views.useThread(threadId).comments
  const { nameOf } = useNames(threadId)
  return first && first.deletedAt === null ? (
    <button type="button" className="comment-quote" onClick={onShow}>
      <span className="visually-hidden">Go to the comment: </span>
      <span className="comment-quote-text">{textOf(first, nameOf)}</span>
    </button>
  ) : null
}

/**
 * A guest's name for their next comment: the one they gave last, until they type another. `null` for anyone else, whose
 * name is known.
 */
function useGuestName() {
  const author = useInvoiceComments().commenter?.author
  const [typed, setTyped] = useState<string | null>(null)
  return author?.type === "guest" ? { name: typed ?? author.name, setTyped } : null
}

interface GuestNameFieldProps {
  guest: NonNullable<ReturnType<typeof useGuestName>>
}

/** Asks a guest for a name, which they can leave out. */
function GuestNameField({ guest }: GuestNameFieldProps) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>Your name (optional)</FieldLabel>
      <Input
        id={id}
        autoComplete="name"
        maxLength={100}
        value={guest.name}
        onChange={(event) => guest.setTyped(event.target.value)}
      />
    </Field>
  )
}

/**
 * Why a comment wasn't posted, with what to do about it: sign in again when the session ended, or load the comments
 * again when they'd now be someone else's. What was typed stays until then.
 */
function WriteError({ id, error }: { id?: string | undefined; error: Error }) {
  const { subject } = useInvoiceComments()
  const { refresh } = commentsRepository.views.useThreads(subject)
  const { href } = useLocation()
  const code = error instanceof BetterAppsClientError ? error.code : null
  return (
    <div className="write-error" role="alert">
      <p id={id} className="form-error">
        {error.message}
      </p>
      {code === "UNAUTHENTICATED" && (
        <Button
          render={<Link to="/sign-in" search={{ redirect: href }} target="_blank" />}
          nativeButton={false}
          variant="outline"
          size="sm"
        >
          Open a new tab to sign in
        </Button>
      )}
      {code === "CONFLICT" && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            // The form goes with whoever was typing, so focus moves to what stays.
            document.getElementById("timeline-title")?.focus()
            void refresh().catch(() => undefined)
          }}
        >
          Load comments again
        </Button>
      )}
    </div>
  )
}

/** Who can read a thread: whoever can see the invoice, with a link too, or only people with an account here. */
type Audience = "default" | "team"

const audiences = {
  default: { label: "Everyone", hint: "Your team, and anyone with the link", Icon: GlobeIcon },
  team: { label: "Team only", hint: "Hidden from people with the link", Icon: LockIcon }
} as const satisfies Record<Audience, { label: string; hint: string; Icon: typeof GlobeIcon }>

const choices = ["default", "team"] as const satisfies readonly Audience[]

interface AudiencePickerProps {
  audience: Audience
  onPick(audience: Audience): void
}

/** Says who'll be able to read a comment, and changes it. */
function AudiencePicker({ audience, onPick }: AudiencePickerProps) {
  const { label, Icon } = audiences[audience]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="audience"
            aria-label={`Who can read it: ${label}`}
          />
        }
      >
        <Icon />
        <span className="audience-label">{label}</span>
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="audience-menu">
        <DropdownMenuRadioGroup value={audience} onValueChange={(picked: Audience) => onPick(picked)}>
          {choices.map((choice) => (
            <DropdownMenuRadioItem key={choice} value={choice} closeOnClick>
              <span>
                {audiences[choice].label}
                <small>{audiences[choice].hint}</small>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface CommentBoxProps {
  /** The id of the text itself. */
  id: string
  label: string
  placeholder: string
  /** What the button says. */
  action: string
  /** The thread being replied to, or the subject a new thread starts on, which decides who can be mentioned. */
  target: MentionTarget
  startsFocused?: boolean
  /** Who can read it. */
  audience: Audience
  /** Changes who can read it, when it starts a thread. */
  onPickAudience?: ((audience: Audience) => void) | undefined
  /** Posts what was written, and returns the comment's id. */
  post(body: RichText, guestName: string | undefined): Promise<string>
  /** Why the last one wasn't posted. */
  error: Error | null
  /** Closes the box once a comment is posted, or when it's given up, if it closes. */
  onClose?: (() => void) | undefined
}

/**
 * Where a comment is written: its text and how it looks, people to mention, emoji, files, and who can read it. Files can
 * be dropped anywhere on it or pasted into the text.
 */
function CommentBox(props: CommentBoxProps) {
  const { id, label, placeholder, action, target, startsFocused, audience, onPickAudience, post, error, onClose } =
    props
  const isTeam = useTeamMember() !== null
  const guest = useGuestName()
  const files = useCommentFiles()
  const attachRef = useRef<HTMLButtonElement>(null)
  const [isPosting, setPosting] = useState(false)
  const editor = useCommentEditor({
    id,
    label,
    placeholder,
    startsFocused,
    describedBy: error ? `${id}-error ${id}-hint` : `${id}-hint`,
    isInvalid: error !== null
  })
  const isEmpty = useIsEmpty(editor)
  const isWaiting = isPosting || files.busy

  async function submit() {
    if (!editor || isWaiting) {
      return
    }
    if (isEmpty) {
      editor.commands.focus()
      return
    }
    // The comment shows at once. If the server refuses it, it's removed again and the text comes back.
    const body = bodyIn(editor)
    // Files picked while the comment posts wait for the next one.
    const picked = files.take()
    editor.commands.clearContent(true)
    setPosting(true)
    let commentId: string
    try {
      commentId = await post(body, guest?.name)
    } catch {
      setPosting(false)
      if (!editor.isDestroyed) {
        // What's been typed since comes after it.
        const since = isEmptyNow(editor) ? [] : bodyIn(editor).content
        editor.commands.setContent({ ...body, content: [...body.content, ...since] }, { emitUpdate: true })
      }
      return
    }
    guest?.setTyped(null)
    await attachTo(picked, commentId)
    setPosting(false)
    // A box with another comment started in it stays open, and one that's gone already mustn't close the one after it.
    if (!editor.isDestroyed && isEmptyNow(editor) && files.uploader.getState().items.length === 0) {
      onClose?.()
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit()
  }

  function cancel() {
    files.clear()
    onClose?.()
  }

  const { label: readers, Icon } = audiences[audience]
  return (
    <CommentForm
      files={files}
      takesDrops={isTeam}
      className="comment-box"
      data-audience={audience}
      onSubmit={handleSubmit}
    >
      <FormatBar editor={editor} />
      <EditorField
        editor={editor}
        target={target}
        mentions={isTeam}
        onSubmitShortcut={() => void submit()}
        onCancel={onClose && isEmpty && files.count === 0 ? cancel : undefined}
        onPasteFiles={isTeam ? (pasted) => void files.uploader.add(pasted) : undefined}
      />
      <DraftFiles files={files} returnFocus={attachRef} fallbackFocusId={id} />
      {guest && <GuestNameField guest={guest} />}
      {error && <WriteError id={`${id}-error`} error={error} />}
      <div className="box-foot">
        <div className="box-tools">
          {isTeam && <AttachButton files={files} buttonRef={attachRef} />}
          {isTeam && <MentionButton editor={editor} />}
          <EmojiButton editor={editor} />
        </div>
        {isTeam && onPickAudience && <AudiencePicker audience={audience} onPick={onPickAudience} />}
        {isTeam && !onPickAudience && (
          <span className="audience">
            <Icon aria-hidden="true" />
            <span className="visually-hidden">Who can read it: </span>
            <span className="audience-label">{readers}</span>
          </span>
        )}
        <span id={`${id}-hint`} className="visually-hidden">
          {files.busy ? "Files are still uploading. " : ""}
          {isTeam ? "Type @ and a name to mention someone. " : ""}
          Ctrl+Enter posts it.
        </span>
        <div className="box-actions">
          {onClose && (
            <Button type="button" variant="ghost" size="sm" onClick={cancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" size="sm" aria-disabled={isEmpty || isWaiting} aria-describedby={`${id}-hint`}>
            {files.busy ? "Uploading" : action}
          </Button>
        </div>
      </div>
    </CommentForm>
  )
}

/** Starts a thread on the invoice, at the end of its timeline. */
export function Composer() {
  const viewer = useViewer()
  const isTeam = useTeamMember() !== null
  const { subject } = useInvoiceComments()
  const create = useCreateThread()
  const [audience, setAudience] = useState<Audience>("default")
  return (
    <div className="composer">
      <Avatar size="sm" aria-hidden="true">
        <AvatarFallback>{viewer ? initials(viewer.name) : <UserIcon size={14} />}</AvatarFallback>
      </Avatar>
      <CommentBox
        id="new-comment"
        label="Comment on the invoice"
        placeholder={isTeam ? "Write a comment, or type @ to mention someone" : "Write a comment"}
        action="Comment"
        target={subject}
        audience={audience}
        onPickAudience={setAudience}
        error={create.error}
        post={async (body, guestName) => {
          const { comment } = await create.mutateAsync({
            ...subject,
            comment: contentOf(body),
            guestName,
            // Nobody signed out can choose, and saying so would be refused.
            ...(isTeam ? { visibility: audience } : {})
          })
          return comment.id
        }}
      />
    </div>
  )
}

/** Changes what one of the viewer's comments says. */
function EditBox({ id, body, nameOf, threadId, onSave, onCancel }: EditBoxProps) {
  const isTeam = useTeamMember() !== null
  const names = new Map(mentionedIn(body).map((userId) => [userId, nameOf(userId) ?? "Former user"]))
  const editor = useCommentEditor({ id, label: "Edit your comment", initial: { body, names }, startsFocused: true })
  const isEmpty = useIsEmpty(editor)

  function save() {
    if (editor && !isEmpty) {
      onSave(bodyIn(editor))
    }
  }

  return (
    <form
      className="comment-box"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <FormatBar editor={editor} />
      <EditorField
        editor={editor}
        target={{ threadId }}
        mentions={isTeam}
        onSubmitShortcut={save}
        onCancel={onCancel}
      />
      <div className="box-foot">
        <div className="box-tools">
          {isTeam && <MentionButton editor={editor} />}
          <EmojiButton editor={editor} />
        </div>
        <div className="box-actions">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" aria-disabled={isEmpty}>
            Save
          </Button>
        </div>
      </div>
    </form>
  )
}

interface EditBoxProps {
  id: string
  /** What it says now. */
  body: RichText
  nameOf: NameOf
  threadId: string
  onSave(body: RichText): void
  onCancel(): void
}

/** Names the people who wrote a thread's comments, and those they mention. */
function useNames(threadId: string) {
  const viewer = useViewer()
  const { users } = commentsRepository.views.useThread(threadId)
  const nameOf: NameOf = (userId) => (userId === viewer?.id ? viewer.name : users[userId]?.name) ?? pickedName(userId)
  return {
    nameOf,
    authorOf(comment: CommentRecord) {
      if (comment.authorType !== "user") {
        // A guest needn't give a name.
        return comment.authorName || (comment.authorType === "guest" ? "Guest" : "Unknown author")
      }
      // Writes don't return their author's name, so the viewer's own comments use the viewer's.
      if (comment.mine) {
        return viewer?.name ?? "You"
      }
      // A visitor with a share link gets the author's name on the comment, without their user id.
      return (comment.authorId && users[comment.authorId]?.name) ?? comment.authorName ?? "Former user"
    }
  }
}

interface ThreadStopProps extends Partial<Pick<StopProps, "marker" | "title" | "at" | "isSameDay" | "isNew">> {
  thread: Thread
  /** Moves focus somewhere that stays, once this thread leaves the timeline. */
  onGone(): void
}

/**
 * A thread on the timeline. It says who started it, unless it's the reason for an answer, which brings its own marker and
 * title. A resolved one is a single line until someone opens it.
 */
export function ThreadStop({ thread, onGone, marker, title, ...stop }: ThreadStopProps) {
  const { opened, setOpened } = useInvoiceComments()
  const { comments } = commentsRepository.views.useThread(thread.id)
  const { authorOf } = useNames(thread.id)
  const [first] = comments
  const author = first ? authorOf(first) : "Someone"
  const titleId = `thread-${thread.id}-title`
  const isResolved = thread.status === "resolved"
  const isOpen = !isResolved || opened.has(thread.id)
  return (
    <Stop
      {...stop}
      titleId={titleId}
      marker={
        marker ?? (
          <Avatar size="sm">
            <AvatarFallback>{initials(author)}</AvatarFallback>
          </Avatar>
        )
      }
      title={
        title ?? (
          <>
            <strong>{first?.mine && first.authorType === "user" ? "You" : author}</strong>{" "}
            {first && <GuestBadge comment={first} />} commented
            {thread.visibility === "team" && (
              <span className="team-only">
                <LockIcon aria-hidden="true" />
                Team only
              </span>
            )}
          </>
        )
      }
    >
      {isResolved && (
        <button
          type="button"
          id={`thread-${thread.id}-toggle`}
          className="stop-toggle"
          aria-expanded={isOpen}
          aria-describedby={titleId}
          onClick={() => setOpened(thread.id, !isOpen)}
        >
          Resolved, {plural(thread.commentCount, "comment", "comments")}
          <ChevronDownIcon aria-hidden="true" />
        </button>
      )}
      {isOpen && <ThreadCard thread={thread} titleId={titleId} author={author} onGone={onGone} />}
    </Stop>
  )
}

interface ThreadCardProps extends Pick<ThreadStopProps, "thread" | "onGone"> {
  titleId: string
  /** Who started it. */
  author: string
}

/** What was said in a thread, with a way to reply and what can be done with it for whoever can comment. */
function ThreadCard({ thread, titleId, author, onGone }: ThreadCardProps) {
  const { commenter, setOpened } = useInvoiceComments()
  const { comments, state, isPending, hasMore, loadMore } = commentsRepository.views.useThread(thread.id)
  const { nameOf, authorOf } = useNames(thread.id)
  const reply = useReply()
  const resolve = useResolveThread()
  const reopen = useReopenThread()
  const remove = useDeleteComment()
  const removeThread = useDeleteThread()
  const [isReplying, setReplying] = useState(false)
  const replyRef = useRef<HTMLButtonElement>(null)
  const wasReplying = useRef(false)
  const canComment = commenter?.canComment ?? false
  const canModerate = commenter?.canModerate ?? false
  const isTeamOnly = thread.visibility === "team"

  // Closing the box takes the focus that was in it, which goes back to the button that opened it.
  useEffect(() => {
    if (wasReplying.current && !isReplying && document.activeElement === document.body) {
      replyRef.current?.focus()
    }
    wasReplying.current = isReplying
  }, [isReplying])

  async function changeStatus() {
    const resolving = thread.status === "open"
    // Resolving folds the thread into one line, taking its focused button, so focus moves to what opens it again.
    setOpened(thread.id, false)
    const changing = (resolving ? resolve : reopen).mutateAsync({ threadId: thread.id })
    requestAnimationFrame(() =>
      document.getElementById(resolving ? `thread-${thread.id}-toggle` : `thread-${thread.id}`)?.focus()
    )
    try {
      await changing
      done(resolving ? "Thread resolved" : "Thread reopened")
    } catch (error) {
      reportError(resolving ? "The thread couldn’t be resolved" : "The thread couldn’t be reopened", error)
    }
  }

  async function deleteThread() {
    const confirmed = await modals.confirm({
      title: "Delete this thread?",
      description: `${plural(thread.commentCount, "comment", "comments")} will be deleted for everyone. This can’t be undone.`,
      confirmLabel: "Delete thread"
    })
    if (!confirmed) {
      return
    }
    const deleting = removeThread.mutateAsync({ threadId: thread.id })
    requestAnimationFrame(onGone)
    try {
      await deleting
      done("Thread deleted")
    } catch (error) {
      reportError("The thread couldn’t be deleted", error)
    }
  }

  async function deleteComment(commentId: string) {
    const last = thread.commentCount <= 1
    const confirmed = await modals.confirm({
      title: last ? "Delete this comment and its thread?" : "Delete this comment?",
      description: last
        ? "It’s the thread’s only comment, so the thread goes too. This can’t be undone."
        : "Its text is removed for everyone. This can’t be undone.",
      confirmLabel: "Delete"
    })
    if (!confirmed) {
      return
    }
    const deleting = remove.mutateAsync({ commentId })
    // The comment's menu leaves with its text, and the thread with its last comment, so focus moves to what stays.
    requestAnimationFrame(() => (last ? onGone() : document.getElementById(`thread-${thread.id}`)?.focus()))
    try {
      await deleting
      done(last ? "Comment and its thread deleted" : "Comment deleted")
    } catch (error) {
      reportError("The comment couldn’t be deleted", error)
    }
  }

  const threadMenu = canModerate && thread.commentCount > 1 && (
    <DropdownMenuItem variant="destructive" onClick={() => void deleteThread()}>
      <Trash2Icon />
      Delete thread
    </DropdownMenuItem>
  )

  return (
    <article id={`thread-${thread.id}`} className="thread" aria-labelledby={titleId} tabIndex={-1}>
      {state === "loading" && comments.length === 0 && <p className="muted">Loading comments</p>}
      <ol className="thread-comments">
        {comments.map((comment, index) => (
          <li key={comment.id}>
            <CommentItem
              comment={comment}
              author={authorOf(comment)}
              pending={isPending(comment.id)}
              canEdit={canComment && comment.mine}
              threadId={thread.id}
              nameOf={nameOf}
              onDelete={() => void deleteComment(comment.id)}
              opening={index === 0 ? { menu: threadMenu } : undefined}
            />
          </li>
        ))}
      </ol>
      {hasMore && (
        <div className="thread-actions">
          <Button
            variant="ghost"
            size="xs"
            aria-describedby={titleId}
            onClick={() => void loadMore().catch(() => undefined)}
          >
            Show more replies
          </Button>
        </div>
      )}
      {canComment && isReplying && (
        <CommentBox
          id={`thread-${thread.id}-reply`}
          label={`Reply to ${author}`}
          placeholder={thread.status === "resolved" ? "Write a reply, which reopens the thread" : "Write a reply"}
          action="Reply"
          target={{ threadId: thread.id }}
          startsFocused
          audience={isTeamOnly ? "team" : "default"}
          error={reply.error}
          post={async (body, guestName) => {
            const { comment } = await reply.mutateAsync({ threadId: thread.id, ...contentOf(body), guestName })
            return comment.id
          }}
          onClose={() => setReplying(false)}
        />
      )}
      {canComment && !isReplying && (
        <div className="thread-actions">
          <Button ref={replyRef} variant="ghost" size="xs" aria-describedby={titleId} onClick={() => setReplying(true)}>
            <ReplyIcon />
            Reply
          </Button>
          <Button variant="ghost" size="xs" aria-describedby={titleId} onClick={() => void changeStatus()}>
            {thread.status === "open" ? <CheckIcon /> : <RotateCcwIcon />}
            {thread.status === "open" ? "Resolve" : "Reopen"}
          </Button>
        </div>
      )}
    </article>
  )
}

interface CommentItemProps {
  comment: CommentRecord
  author: string
  pending: boolean
  /** Whether it's the reader's own, which they can change. */
  canEdit: boolean
  threadId: string
  nameOf: NameOf
  onDelete(): void
  /** What's added when it's the thread's first comment, whose author and day the timeline gives. */
  opening?: { menu: ReactNode } | undefined
}

/** Anyone can type any name, so a guest's says that's all it is. */
const GuestBadge = ({ comment }: { comment: CommentRecord }) =>
  comment.authorType === "guest" && comment.authorName ? <Badge variant="secondary">Guest</Badge> : null

/** One comment, which its author can edit or delete, and anyone in the invoice's organization can react to. */
function CommentItem(props: CommentItemProps) {
  const { comment, author, pending, canEdit, threadId, nameOf, onDelete, opening } = props
  const isTeam = useTeamMember() !== null
  const canModerate = useInvoiceComments().commenter?.canModerate ?? false
  const edit = useEditComment()
  /** What it says, or said before a change to it failed, while it's being edited. */
  const [editing, setEditing] = useState<RichText | null>(null)
  const menuRef = useRef<HTMLButtonElement>(null)
  // Someone's comments also lose their words when their account is removed.
  const deleted = comment.deletedAt !== null || comment.text === ""
  const canDelete = (canEdit || canModerate) && !deleted && !pending
  const isEdited = comment.editedAt !== null && !deleted
  const when = formatTime(comment.createdAt)

  function cancelEdit() {
    setEditing(null)
    requestAnimationFrame(() => menuRef.current?.focus())
  }

  async function save(body: RichText) {
    setEditing(null)
    try {
      await edit.mutateAsync({ commentId: comment.id, ...contentOf(body) })
    } catch (error) {
      setEditing(body)
      reportError("The comment couldn’t be saved", error)
      return
    }
    // The menu is gone while the edit saves, so focus returns to it afterwards, unless it has moved on.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        menuRef.current?.focus()
      }
    })
  }

  const menu = (canDelete || opening?.menu) && (
    <span className="comment-menu">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              ref={menuRef}
              variant="ghost"
              size="icon-xs"
              aria-label={`More for ${canEdit ? "your" : `${author}’s`} comment from ${when}`}
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" style={{ width: "auto" }}>
          {canDelete && canEdit && (
            <DropdownMenuItem onClick={() => setEditing(bodyOf(comment))}>
              <PencilIcon />
              Edit
            </DropdownMenuItem>
          )}
          {opening?.menu}
          {canDelete && canModerate && (
            <RemoveReactionsMenu commentId={comment.id} onRemoved={done} onError={reportError} />
          )}
          {canDelete && (
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )

  return (
    <div className={opening ? "comment comment-opening" : "comment"}>
      {opening ? (
        menu
      ) : (
        <>
          <Avatar size="sm">
            <AvatarFallback>{initials(author)}</AvatarFallback>
          </Avatar>
          <p className="comment-meta">
            <span className="author">{author}</span>
            <GuestBadge comment={comment} />
            <time dateTime={comment.createdAt.toISOString()} title={when}>
              {formatDay(comment.createdAt)}
            </time>
            {isEdited && <span>Edited</span>}
            {pending && <span>Sending</span>}
            {menu}
          </p>
        </>
      )}
      {deleted && <p className="comment-body deleted">This comment was deleted.</p>}
      {!deleted && editing && (
        <EditBox
          id={`comment-${comment.id}-edit`}
          body={editing}
          nameOf={nameOf}
          threadId={threadId}
          onSave={(body) => void save(body)}
          onCancel={cancelEdit}
        />
      )}
      {!deleted && !editing && <CommentBody comment={comment} nameOf={nameOf} />}
      {opening && (isEdited || pending) && (
        <p className="comment-meta">
          {isEdited && <span>Edited</span>}
          {pending && <span>Sending</span>}
        </p>
      )}
      {!deleted && !pending && <CommentFileList commentId={comment.id} />}
      {!deleted && !pending && !editing && <CommentReactions commentId={comment.id} readOnly={!isTeam} />}
    </div>
  )
}
