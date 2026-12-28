import { createFileRoute } from "@tanstack/react-router"
import { DomainsPage } from "../../../../domains/DomainsPage"

export const Route = createFileRoute("/_app/_home/_manage/domains/")({
  head: () => ({ meta: [{ title: "Domains | Better Forms" }] }),
  component: DomainsPage
})
