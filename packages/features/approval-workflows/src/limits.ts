/** The most of everything that isn't about a flow's own shape. */
export const limits = {
  /** People one requirement can ask, and members of a role that can be counted. */
  people: 100,
  note: 2000,
  responseBytes: 4 * 1024,
  dataBytes: 16 * 1024,
  /** An organization's flow, since every run keeps a copy, and how many it can have. */
  flowBytes: 64 * 1024,
  orgFlows: 100,
  anchorBytes: 4 * 1024,
  /** What a program outside the app can send: a note and data, however they're escaped. */
  bodyBytes: 32 * 1024,
  /** The fewest characters of a check's token, which works for every organization's records. */
  tokenLength: 32,
  /** Runs in one `startMany`, steps in one `approveMany` and records in one `statusMany`. */
  bulk: 50,
  page: 20,
  maxPage: 50,
  inboxCount: 100
} as const
