/** A room's name inside a sentence, such as "the Hall". One with a number or a letter goes without, such as "Room 4". */
export const theRoom = ({ name }: { name: string }) => (/^the\b|\d|(?:^|\s)\S$/i.test(name) ? name : `the ${name}`)

/** Words at the start of a sentence. */
export const atStart = (words: string) => words.replace(/^the /, "The ")

/** The same at the start of a sentence, such as "The Hall". */
export const TheRoom = (room: { name: string }) => atStart(theRoom(room))

/** A room with its building, such as "the Hall at The Annex". */
export const roomAt = (room: { name: string; location: { name: string } }) =>
  `${theRoom(room)} at ${room.location.name}`
