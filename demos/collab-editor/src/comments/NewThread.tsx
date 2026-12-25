import { useCreateThread } from "@better-apps/comments/react"
import { pageSubject } from "../subjects"
import { CommentForm } from "./CommentForm"
import type { PageComments } from "./usePageComments"
import type { Words } from "./wordsAnchor"

interface NewThreadProps {
  words: Words
  comments: PageComments
}

/** Where a comment about the words someone selected is written. */
export function NewThread({ words, comments }: NewThreadProps) {
  const { mutate: create } = useCreateThread()
  const subject = pageSubject(comments.pageId)

  async function post(body: string) {
    const { thread, comment } = await create({ ...subject, anchor: { kind: "words", value: words }, body })
    comments.openThread(thread.id)
    return comment.id
  }

  return (
    <section className="thread-card new-thread" aria-label="New comment">
      <header className="thread-header">
        <blockquote>{words.quote}</blockquote>
      </header>
      <CommentForm
        label="New comment"
        placeholder="Say something about these words"
        action="Comment"
        target={subject}
        startsFocused
        post={post}
        onDone={comments.announce}
        onCancel={comments.dropDraft}
      />
    </section>
  )
}
