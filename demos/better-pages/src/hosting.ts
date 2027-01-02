/** The hosted demos use seeded accounts and link invitations, with no outbound email service. */
export const usesPostgres = import.meta.env.MODE === "aws" || import.meta.env.MODE === "azure"
export const hosted = usesPostgres || import.meta.env.MODE === "cloudflare"
