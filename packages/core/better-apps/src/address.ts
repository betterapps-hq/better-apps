// The parts of an address that the server and the browser's client have to write alike. The client bundles this file, so
// it has no server code.

/** A feature's part of its address: its id in kebab-case, so `shortLinks` answers at `/short-links`. */
export const featureSegment = (id: string) => id.replace(/([a-z\d])([A-Z])/g, "$1-$2").toLowerCase()

/** A value as JSON a header can carry: only printable ASCII, with the rest of its characters escaped. */
export const toHeaderJson = (value: unknown) =>
  JSON.stringify(value).replace(
    /[^\x20-\x7e]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`
  )
