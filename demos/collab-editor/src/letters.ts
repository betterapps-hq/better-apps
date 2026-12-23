// The letters the app comes with. The rooms app imports them too, so nothing here may use the app's server.
export const letters = [
  { id: "next-program", title: "To whoever writes the next program" },
  { id: "night-shift", title: "To whoever runs the machine tonight" }
] as const

export type Letter = (typeof letters)[number]

export const letterOf = (letterId: string): Letter | undefined => letters.find(({ id }) => id === letterId)

/** The record a letter's page joins the room of. */
export const subjectOf = ({ id }: { id: string }) => ({ subjectType: "letter", subjectId: id }) as const
