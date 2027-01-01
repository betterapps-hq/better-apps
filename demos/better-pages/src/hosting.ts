/** The hosted demos use seeded accounts and link invitations, with no outbound email service. */
export const hosted = import.meta.env.MODE === "aws" || import.meta.env.MODE === "azure"
