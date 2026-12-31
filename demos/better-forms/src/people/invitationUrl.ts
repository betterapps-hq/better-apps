import { homeAddress } from "../lib/addresses"

/** Where someone who's invited joins the team. */
export const invitationUrl = (invitationId: string): string => homeAddress(`/join/${invitationId}`)
