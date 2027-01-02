import { useRef } from "react"
import { commentsRepository } from "../repositories"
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
  const { mutateAsync: create } = commentsRepository.useCreateThread()
  const subject = pageSubject(comments.pageId)
  const card = useRef<HTMLElement>(null)

  async function post(text: string) {
    const { thread, comment } = await create({
      ...subject,
      anchor: { kind: "words", value: words },
      comment: { text }
    })
    if (card.current) {
      // Its thread takes its place, unless the viewer went on to something else meanwhile.
      comments.openThread(thread.id)
    }
    return comment.id
  }

  return (
    <section ref={card} className="thread-card new-thread" aria-label="New comment">
      <header className="thread-header">
        <blockquote>{words.quote}</blockquote>
      </header>
      <CommentForm
        label="New comment"
        placeholder="Say something about these words"
        action="Comment"
        target={subject}
        startsFocused
        closesAfter
        post={post}
        onDone={comments.announce}
        onCancel={comments.dropDraft}
      />
    </section>
  )
}
