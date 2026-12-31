import { buttonVariants } from "@buildkitgg/shadcn"
import { MailIcon } from "lucide-react"
import type { FormBrand } from "../server/publicForm.server"

/** Starts an email to the organization, when it says where to write to. */
export function WriteButton({ brand: { name, contactEmail } }: { brand: FormBrand }) {
  return (
    contactEmail && (
      <a href={`mailto:${contactEmail}`} className={buttonVariants({ className: "button-wide" })}>
        <MailIcon />
        Write to {name}
      </a>
    )
  )
}
