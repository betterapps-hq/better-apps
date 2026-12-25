import { useSpace } from "../spaces/useSpace"

export interface CommentAuthor {
  userId: string | null
  name: string | null
  /** Whether they're in the space without an account. */
  isGuest: boolean
}

interface Written {
  authorId: string | null
  authorName: string | null
  mine: boolean
}

/** Finds who wrote a comment, also when they've left the space since. */
export function useAuthorOf(users: Readonly<Record<string, { name: string | null }>>) {
  const { people, viewer } = useSpace()
  return ({ authorId, authorName, mine }: Written): CommentAuthor => {
    const userId = mine ? viewer.id : authorId
    const member = people.find(({ id }) => id === userId)
    return {
      userId,
      name: member?.name ?? users[userId ?? ""]?.name ?? authorName ?? "Someone who left",
      isGuest: member !== undefined && member.email === null
    }
  }
}
