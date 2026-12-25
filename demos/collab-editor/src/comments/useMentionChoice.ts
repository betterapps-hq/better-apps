import { useSuggestMentions } from "@better-apps/comments/react"
import { useEditorState, type Editor } from "@tiptap/react"
import { useEffect, useEffectEvent, useState } from "react"
import { useSpace } from "../spaces/useSpace"
import type { pageSubject } from "../subjects"
import { mentionQueryIn } from "./mentionQuery"

/** The thread being replied to, or the page a new one starts on, which decides who can be mentioned. */
export type MentionTarget = { threadId: string } | ReturnType<typeof pageSubject>

/** The most people to choose from. */
const mostShown = 5

/** The people to choose from while a name is typed after `@`, and which of them Enter would pick. */
export function useMentionChoice(editor: Editor | null, target: MentionTarget) {
  const { viewer } = useSpace()
  const { search } = useSuggestMentions(target)
  const typed = useEditorState({ editor, selector: ({ editor: now }) => now && mentionQueryIn(now) })
  const [found, setFound] = useState<readonly { id: string; name: string }[]>([])
  const [index, setIndex] = useState(0)
  // Where the list was closed, so it stays closed there.
  const [closedAt, setClosedAt] = useState<number | null>(null)
  const query = typed && typed.from !== closedAt ? typed : null
  const term = query?.term
  const find = useEffectEvent(async (name: string) => {
    const people = await search(name).catch(() => [])
    return people.filter(({ id }) => id !== viewer.id).slice(0, mostShown)
  })

  useEffect(() => {
    let isCurrent = true
    if (term !== undefined) {
      void find(term).then((people) => {
        if (isCurrent) {
          setFound(people.map(({ id, name }) => ({ id, name: name ?? "Someone" })))
          setIndex(0)
        }
      })
    }
    return () => {
      isCurrent = false
    }
  }, [term])

  // The last people found stay until the next are in, so the list doesn't flicker while someone types.
  const people = query ? found : []
  return {
    people,
    current: people[Math.min(index, people.length - 1)],
    move: (step: number) => setIndex((before) => (before + step + people.length) % people.length),
    point: setIndex,
    close: () => setClosedAt(query?.from ?? null),
    pick: (userId: string) => {
      if (editor && query) {
        editor
          .chain()
          .focus()
          .insertContentAt({ from: query.from, to: editor.state.selection.from }, [
            { type: "mention", attrs: { id: userId } },
            { type: "text", text: " " }
          ])
          .run()
      }
    }
  }
}
