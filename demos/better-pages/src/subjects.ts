// The records the app's features attach to.

/** A page, which has comments, and a room with everyone who has it open. */
export const pageSubject = (pageId: string) => ({ subjectType: "page", subjectId: pageId }) as const

/** A space, which has an invite link, and a room with everyone who's in it. */
export const spaceSubject = (spaceId: string) => ({ subjectType: "space", subjectId: spaceId }) as const
