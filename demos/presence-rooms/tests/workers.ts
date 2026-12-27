// What the routes need of `cloudflare:workers`, which Node doesn't have.

/** What a room's class builds on. The rooms themselves run in the app, so none is made here. */
export class DurableObject {}

/** The app's rooms, once a test has started it. */
export const env: Record<string, unknown> = {}
