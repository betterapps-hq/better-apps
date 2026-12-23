/** An invoice's approval, as the workflows feature and its hooks take it. */
export const approvalOf = (invoiceId: string) =>
  ({ subjectType: "invoice", subjectId: invoiceId, flow: "invoice-approval" }) as const
