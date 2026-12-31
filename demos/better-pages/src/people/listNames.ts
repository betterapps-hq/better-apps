import { firstNameOf } from "./person"

type Named = { name: string | null }

const list = new Intl.ListFormat("en-US")

/** People's first names in a sentence, such as "Grace, Alan and 3 more". */
export function listNames(people: readonly Named[], most = 3): string {
  const names = people.map(firstNameOf)
  const rest = names.length - most
  const shown = rest > 0 ? [...names.slice(0, most - 1), `${rest + 1} more`] : names
  // The app's copy has no comma before "and", which `Intl` puts there in American English.
  return list.format(shown).replace(/, and /, " and ")
}

/** What people are doing, such as "Grace and Alan are writing". */
export const sayWhat = (people: readonly Named[], what: string) =>
  `${listNames(people)} ${people.length === 1 ? "is" : "are"} ${what}`

/** The same where there's room for one name, such as "Grace is writing" or "3 people writing". */
export const sayWhatBriefly = (people: readonly Named[], what: string) =>
  people.length === 1 ? sayWhat(people, what) : `${people.length} people ${what}`
