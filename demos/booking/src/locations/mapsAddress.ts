/** Where a building's address opens as a map. */
export const mapsAddress = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
