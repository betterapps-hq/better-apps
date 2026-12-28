/** Every sample account's password. The accounts exist only where the demo is on. */
export const demoPassword = "better-forms-demo"

/** The accounts the sign-in page offers, one for each role. */
export const demoPeople = [
  { name: "Alex Moreno", email: "alex@example.com", role: "owner", about: "Owner, Harbor Repair Café" },
  { name: "Nadia Brooks", email: "nadia@example.com", role: "admin", about: "Admin, Harbor Repair Café" },
  { name: "Theo Lang", email: "theo@example.com", role: "member", about: "Member, Harbor Repair Café" }
] as const
