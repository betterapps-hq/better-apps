/** Whether a booking gives someone a place, so they get to know where it is. Scheduling has the same rule for `location`. */
export const hasPlace = (status: string | undefined) =>
  status === "confirmed" || status === "offered" || status === "invited"
