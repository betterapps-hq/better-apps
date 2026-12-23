// The people, links and invoices the app comes with. It has no sign-in: a page says who it's for in its address, so two
// tabs can be two people.
export const people = [
  { id: "ada", name: "Ada Lovelace" },
  { id: "grace", name: "Grace Hopper" },
  { id: "alan", name: "Alan Turing" }
] as const

export type PersonId = (typeof people)[number]["id"]

/** Links that show the invoice to someone who isn't signed in. Only one lets them see who's here. */
export const links = [
  { id: "team", name: "Guest with a team link", canSeeTeam: true },
  { id: "view", name: "Guest with a view link", canSeeTeam: false }
] as const

export type LinkId = (typeof links)[number]["id"]

/** Who a page is for: one of the people, or whoever opened one of the links. */
export type Visitor = PersonId | LinkId

export const visitors: readonly { id: Visitor; name: string }[] = [...people, ...links]

/** The header a page names its visitor in. */
export const visitorHeader = "x-demo-visitor"

export interface InvoiceLine {
  id: string
  description: string
  amount: number
}

export interface Invoice {
  id: string
  customer: string
  due: string
  note: string
  lines: readonly InvoiceLine[]
}

/** The record whose room an invoice's page joins. */
export const subjectOf = ({ id }: Invoice) => ({ subjectType: "invoice", subjectId: id }) as const

export const invoices: readonly Invoice[] = [
  {
    id: "INV-1042",
    customer: "Northwind Traders",
    due: "2026-02-14",
    note: "Payment is due within thirty days. Please quote the invoice number with your transfer.",
    lines: [
      { id: "design", description: "Website design", amount: 4200 },
      { id: "build", description: "Website development", amount: 7800 },
      { id: "copy", description: "Copywriting for twelve pages", amount: 1800 },
      { id: "hosting", description: "Hosting for one year", amount: 480 }
    ]
  },
  {
    id: "INV-1043",
    customer: "Contoso",
    due: "2026-03-01",
    note: "This covers the first of three workshops. The next one is planned for the spring.",
    lines: [
      { id: "workshop", description: "Accessibility workshop", amount: 2400 },
      { id: "travel", description: "Travel", amount: 310 }
    ]
  }
]
