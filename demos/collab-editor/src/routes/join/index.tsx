import { createFileRoute } from "@tanstack/react-router"
import { DeadLink } from "../../join/DeadLink"

/** Where a short link that doesn't work leads. */
export const Route = createFileRoute("/join/")({
  head: () => ({ meta: [{ title: "Link doesn’t work | Better Pages" }] }),
  component: DeadLink
})
