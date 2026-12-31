import type { SeedContext } from "../../../tooling/adapter-test/test/seed-context.js"
import type { PersonState } from "../src/protocol.js"
import type { Place } from "../src/protocol.js"

export function seedPresence(
  random: SeedContext,
  users: readonly string[],
  subjects: readonly { subjectType: string; subjectId: string }[],
  cursor: () => Place
) {
  const rooms = new Map<string, { subjectType: string; subjectId: string; people: PersonState[] }>()
  for (const { subjectType, subjectId } of subjects) {
    if (rooms.has(subjectId)) {
      continue
    }
    const at = random.date().getTime()
    const people = random.sample(users, 6).map((userId): PersonState => {
      const away = random.chance(0.2)
      return {
        id: random.id(),
        type: "user",
        userId,
        name: null,
        image: null,
        status: away ? "away" : "present",
        metadata: null,
        selection: null,
        cursor: away ? null : { ...cursor(), at, since: at - 1000 }
      }
    })
    if (people.length) {
      rooms.set(subjectId, { subjectType, subjectId, people })
    }
  }
  return [...rooms.values()]
}
