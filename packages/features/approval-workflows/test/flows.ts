import type { Flow } from "../src/flow.js"

const days = (count: number) => count * 24 * 60 * 60

/** The flows from the spec. */
export const designApproval = {
  name: "Design approval",
  steps: [
    { key: "designer", requires: [{ starter: true }], revises: true },
    {
      key: "brand",
      requires: [{ check: "brand" }],
      deadline: { dueAfter: days(1) },
      on: { reject: { to: "designer", max: 3 } }
    },
    {
      key: "reviews",
      requires: [
        { group: "legal", when: "makesClaims" },
        { chosen: "client", count: "all" }
      ],
      deadline: { dueAfter: days(5), remindBefore: days(1) },
      on: { changes: "designer" }
    },
    { key: "publish", requires: [{ role: "account-manager" }] }
  ]
} as const satisfies Flow

export const seniorReview = {
  name: "Senior review",
  steps: [
    { key: "designer", requires: [{ starter: true }], revises: true },
    {
      key: "brand",
      requires: [{ check: "brand" }],
      on: {
        reject: [
          { to: "senior", when: "manyIssues" },
          { to: "designer", max: 3 }
        ]
      }
    },
    { key: "reviews", requires: [{ group: "legal" }, { chosen: "client", count: "all" }] }
  ],
  detours: [{ key: "senior", requires: [{ group: "senior-designers" }], on: { approve: "reviews" } }]
} as const satisfies Flow

export const structureApplication = {
  name: "Structure application",
  separate: true,
  steps: [
    { key: "staff", requires: [{ group: "staff" }] },
    {
      key: "committee",
      requires: [{ group: "committee", vote: { quorum: "majority", closed: true } }],
      deadline: { dueAfter: days(14) },
      on: { reject: "appeal", overdue: [{ to: "committee", max: 1 }, "hearing"] }
    },
    { key: "board", requires: [{ role: "board", count: 2, when: "structural" }], deadline: { dueAfter: days(14) } }
  ],
  detours: [
    {
      key: "appeal",
      requires: [{ starter: true }],
      deadline: { dueAfter: days(14) },
      on: { approve: "hearing", overdue: "rejected" }
    },
    {
      key: "hearing",
      requires: [{ role: "board", vote: { quorum: "majority" } }],
      deadline: { dueAfter: days(14) },
      on: { approve: "approved", overdue: [{ to: "hearing", max: 1 }, "rejected"] }
    }
  ]
} as const satisfies Flow

export const hostApproval = {
  name: "Host approval",
  steps: [{ key: "host", requires: [{ group: "host" }], deadline: { dueAfter: days(1) }, on: { overdue: "approved" } }],
  detours: [
    {
      key: "starter",
      name: "Waiting for the guest",
      requires: [{ starter: true }],
      revises: true,
      deadline: { dueAfter: days(2) },
      on: { approve: "host", overdue: "rejected" }
    }
  ]
} as const satisfies Flow

export const invoicePayment = {
  name: "Invoice payment",
  steps: [
    { key: "manager", requires: [{ role: "manager" }], deadline: { dueAfter: days(3) } },
    { key: "finance", requires: [{ group: "finance", when: "overLimit" }] },
    { key: "payment", requires: [{ check: "payment" }], deadline: { dueAfter: 3600 }, on: { reject: "declined" } }
  ],
  detours: [{ key: "declined", name: "Card declined", requires: [{ group: "finance" }], on: { approve: "payment" } }]
} as const satisfies Flow

export const names = {
  groups: new Set(["legal", "senior-designers", "staff", "committee", "host", "finance"]),
  conditions: new Set(["makesClaims", "manyIssues", "structural", "overLimit"]),
  checks: new Set(["brand", "payment"])
}
