import { buttonVariants } from "@buildkitgg/shadcn"
import { createLink } from "@tanstack/react-router"
import type { ComponentProps } from "react"

interface ButtonAnchorProps extends ComponentProps<"a"> {
  variant?: "default" | "outline"
  size?: "default" | "lg"
}

const ButtonAnchor = ({ variant, size, className, ...anchor }: ButtonAnchorProps) => (
  // `createLink` gives it its address and its words.
  // oxlint-disable-next-line jsx-a11y/anchor-has-content
  <a data-slot="button" className={buttonVariants({ variant, size, className })} {...anchor} />
)

/** A link that looks like a button. A `Button` drawn as a link would tell screen readers it's a button. */
export const ButtonLink = createLink(ButtonAnchor)
