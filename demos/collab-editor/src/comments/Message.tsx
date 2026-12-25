import { useDeleteComment, useEditComment, type useThread, type Viewer } from "@better-apps/comments/react"
import { useSubjectReactions } from "@better-apps/reactions/react"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@buildkitgg/shadcn"
import { EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import type { CommentTypes, ReactionTypes } from "../appTypes"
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

type LoadedThread = ReturnType<typeof useThread<CommentTypes>>

interface MessageProps {
  comment: LoadedThread["comments"][number]
  users: LoadedThread["users"]
  viewer: Viewer | null
  threadId: string
  /** The viewer changed something about it. */
  onChange(): void
}

/** A comment in a thread, with its files and reactions. People can change their own. */
export function Message({ comment, users, viewer, threadId, onChange }: MessageProps) {
  const authorOf = useAuthorOf(users)
  const { mutate: edit } = useEditComment()
  const { mutate: remove } = useDeleteComment()
  const [isEditing, setEditing] = useState(false)
  const { id: commentId, mine, createdAt, editedAt } = comment
  const reactions = useSubjectReactions<ReactionTypes>(commentSubject(commentId))
  const body = comment.body as string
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
            initial={body}
            startsFocused
            closesAfter
            post={async (changed) => (await edit({ commentId, body: changed })).comment.id}
            onDone={() => {
              setEditing(false)
              onChange()
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <CommentText body={body} users={users} />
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
