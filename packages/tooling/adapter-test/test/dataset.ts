import { Faker, en } from "@faker-js/faker"

type DatasetOptions = {
  seed: number
  subjects: number
  authors: number
  comments: number
  reactions: number
  distribution: "uniform" | "skewed"
}

const from = Date.UTC(2025, 0, 1)
const to = Date.UTC(2026, 0, 1) - 1

/** Build rows for adapterTestSchema without reading a clock or sharing a random stream with other tests. */
export function createDataset(options: DatasetOptions) {
  const { seed, subjects, authors, comments, reactions, distribution } = options
  for (const [name, count] of Object.entries({ subjects, authors, comments, reactions })) {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new RangeError(`${name} must be a non-negative integer.`)
    }
  }
  if (comments && (!subjects || !authors)) {
    throw new RangeError("Comments need at least one subject and one author.")
  }
  if (reactions && !comments) {
    throw new RangeError("Reactions need at least one comment.")
  }
  const faker = new Faker({ locale: en, seed })
  const names = Array.from({ length: authors }, () => faker.person.fullName())
  // Cubing a uniform draw sends about half the traffic to one eighth of the available rows.
  function pick(size: number) {
    const draw = faker.number.float()
    return Math.floor((distribution === "skewed" ? draw ** 3 : draw) * size)
  }
  const width = String(comments).length
  const entries = Array.from({ length: comments }, (_, index) => {
    const createdAt = faker.date.between({ from, to })
    return {
      id: String(index).padStart(width, "0"),
      subjectId: "subject-" + pick(subjects),
      authorName: names[pick(authors)]!,
      body: faker.lorem.sentences(faker.number.int({ min: 1, max: 5 })),
      score: faker.number.int({ min: 0, max: 100 }),
      views: faker.number.int({ min: 0, max: 50000 }),
      pinned: faker.datatype.boolean(0.02),
      tags: faker.datatype.boolean(0.3)
        ? faker.helpers.arrayElements(["question", "feedback", "bug", "idea"], { min: 1, max: 3 })
        : null,
      metadata: faker.datatype.boolean(0.5)
        ? { source: faker.helpers.arrayElement(["web", "mobile", "email"]), resolved: faker.datatype.boolean() }
        : null,
      createdAt,
      updatedAt: faker.datatype.boolean(0.2) ? faker.date.between({ from: createdAt, to }) : null
    }
  })
  // Popular comments should appear throughout the cursor pages, independent of their id.
  const targets = faker.helpers.shuffle(entries)
  const places = new Map<string, number>()
  const responses = Array.from({ length: reactions }, (_, index) => {
    const commentId = targets[pick(comments)]!.id
    const place = (places.get(commentId) ?? 0) + 1
    places.set(commentId, place)
    return { id: String(index), commentId, place, emoji: faker.helpers.arrayElement(["👍", "❤️", "🎉", "👀", "🤔"]) }
  })
  return { comments: entries, reactions: responses }
}
