// What the photos of locations and rooms are on. Their ids are the location's and the room's.
export const locationType = "booking.location"
export const roomType = "booking.room"

export type PlaceType = typeof locationType | typeof roomType

/** The pictures every browser shows. The server holds people to it, and the pages say it in words. */
export const photoLimits = {
  maxSize: 10 * 1024 * 1024,
  contentTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"],
  // A new photo goes on before the one it replaces comes off, so there's always one.
  maxFiles: 2
}
