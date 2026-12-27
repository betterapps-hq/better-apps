/** The most rooms that one call to scheduling can name. */
const roomsPerCall = 100

/** The `resourceId` to ask scheduling with. With too many rooms to name it's left out, and the answer has every room. */
export const roomFilter = (roomIds: readonly string[]) => (roomIds.length > roomsPerCall ? undefined : [...roomIds])
