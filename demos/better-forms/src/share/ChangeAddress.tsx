import { domainsRepository } from "@better-apps/domains/react"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@buildkitgg/shadcn"
import { useState } from "react"
import { AddressForm } from "./AddressForm"

/** Opens what a form's address can be changed to. */
export function ChangeAddress({ formId, slug }: { formId: string; slug: string }) {
  const [isOpen, setOpen] = useState(false)
  const { domains } = domainsRepository.views.useDomains()
  const working = domains
    .filter(({ status }) => status === "active")
    .toSorted((one, other) => Number(other.kind === "custom") - Number(one.kind === "custom"))
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger className="text-link change-address">Change the address</PopoverTrigger>
      <PopoverContent align="end" className="address-popover is-sheet-on-phone">
        <PopoverTitle className="address-title">Change the address</PopoverTitle>
        <AddressForm formId={formId} slug={slug} domains={working} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}
