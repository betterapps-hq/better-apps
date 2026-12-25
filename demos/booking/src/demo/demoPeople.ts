/** Every sample account's password. The accounts exist only where the demo is on. */
export const demoPassword = "better-booking-demo"

/** The accounts the sign-in page offers, one for each role and one in another organization. */
export const demoPeople = [
  { name: "Ada Lovelace", email: "ada@example.com", about: "Owner, Hollis Street Music" },
  { name: "Grace Hopper", email: "grace@example.com", about: "Admin, Hollis Street Music" },
  { name: "Alan Turing", email: "alan@example.com", about: "Owner, Globex" }
] as const
