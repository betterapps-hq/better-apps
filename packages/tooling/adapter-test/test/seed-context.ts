import { Faker, en } from "@faker-js/faker"

export type SeedContext = ReturnType<typeof seedContext>

/** Derive an independent random stream per organization and feature. */
export function seedContext(seed: number, organization: number, feature: string) {
  const faker = new Faker({ locale: en, seed })
  faker.seed([seed, organization, ...Array.from(feature, (c) => c.charCodeAt(0))])
  return {
    id: () => faker.string.hexadecimal({ length: 24, prefix: "", casing: "lower" }),
    pick: <T>(values: readonly T[]) => faker.helpers.arrayElement(values),
    sample: <T>(values: readonly T[], max: number) =>
      faker.helpers.arrayElements(values, { min: 0, max: Math.min(max, values.length) }),
    chance: (p: number) => faker.datatype.boolean(p),
    // A few busy records get most of the traffic.
    popularity: (max: number) => Math.floor(faker.number.float() ** 3 * max),
    date: () => faker.date.between({ from: Date.UTC(2025, 0, 1), to: Date.UTC(2025, 11, 1) }),
    later: (from: Date) => faker.date.between({ from, to: from.getTime() + 86400000 }),
    text: () => faker.lorem.sentences(faker.number.int({ min: 1, max: 5 }))
  }
}
