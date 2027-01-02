import { type CommentOf, type Viewer } from "@better-apps/comments/react"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import type { CommentTypes } from "../appTypes"
import { commentsRepository, reactionsRepository } from "../repositories"
import { modals } from "../ui"
import { AuthorLine } from "./AuthorLine"
import { CommentFiles } from "./CommentFiles"
import { CommentForm } from "./CommentForm"
import { CommentReactions } from "./CommentReactions"
import { CommentText } from "./CommentText"
import { ReactButton } from "./ReactButton"
import { commentSubject } from "./reactionEmojis"
import { reportRefusal } from "./reportRefusal"
import { useAuthorOf } from "./useAuthorOf"

interface MessageProps {
  comment: CommentOf<CommentTypes>
  users: ReturnType<typeof commentsRepository.views.useThread>["users"]
  viewer: Viewer | null
  threadId: string
  /** The viewer changed something about it. */
  onChange(): void
}

/** A comment in a thread, with its files and reactions. People can change their own. */
export function Message({ comment, users, viewer, threadId, onChange }: MessageProps) {
  const authorOf = useAuthorOf(users)
  const { mutateAsync: edit } = commentsRepository.useEditComment()
  const { mutateAsync: remove } = commentsRepository.useDeleteComment()
  const [isEditing, setEditing] = useState(false)
  const { id: commentId, mine, text, createdAt, editedAt } = comment
  const reactions = reactionsRepository.views.useSubjectReactions(commentSubject(commentId))
  const mayEdit = mine && viewer?.canComment === true
  const mayDelete = mayEdit || viewer?.canModerate === true

  async function confirmRemoval() {
    const isSure = await modals.confirm({
      title: "Delete this comment?",
      description: "Its files and reactions go with it. You can’t undo this.",
      confirmLabel: "Delete comment"
    })
    if (isSure && (await reportRefusal("The comment wasn’t deleted", async () => remove({ commentId })))) {
      onChange()
    }
  }

  return (
    <article className="message">
      <AuthorLine author={authorOf(comment)} at={createdAt} isEdited={editedAt !== null}>
        <span className="message-tools">
          {viewer?.canComment && <ReactButton commentId={commentId} reactions={reactions} onReact={onChange} />}
          {mayDelete && !isEditing && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More" />}>
                <EllipsisIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {mayEdit && (
                  <DropdownMenuItem onClick={() => setEditing(true)}>
                    <PencilIcon />
                    Edit
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem variant="destructive" onClick={() => void confirmRemoval()}>
                  <Trash2Icon />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </span>
      </AuthorLine>
      <div className="message-body">
        {isEditing ? (
          <CommentForm
            label="Edit comment"
            placeholder=""
            action="Save"
            target={{ threadId }}
            initial={text}
            startsFocused
            closesAfter
            post={async (changed) => (await edit({ commentId, text: changed })).comment.id}
            onDone={() => {
              setEditing(false)
              onChange()
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <CommentText text={text} users={users} />
        )}
        <CommentFiles commentId={commentId} />
        <CommentReactions
          commentId={commentId}
          reactions={reactions}
          canReact={viewer?.canComment === true}
          onReact={onChange}
        />
      </div>
    </article>
  )
}
