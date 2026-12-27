/** Where a building's address opens as a map. */
export const mapsAddress = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`

/** The part of an address that people in town need, such as "18 Hollis Street". */
export const streetOf = (address: string) => address.split(",", 1)[0]!
