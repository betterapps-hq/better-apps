/** The owner approves an invoice for this much or more too: 1,000.00, in cents. */
export const ownerLimit = 100_000

/** An invoice's approval, as the workflows feature and its hooks take it. */
export const approvalOf = (invoiceId: string) =>
  ({ subjectType: "invoice", subjectId: invoiceId, flow: "invoice-approval" }) as const
