import { createFileRoute } from "@tanstack/react-router"
import { BrandPage } from "../../../../brand/BrandPage"

export const Route = createFileRoute("/_app/_home/_manage/brand")({
  head: () => ({ meta: [{ title: "Your brand | Better Forms" }] }),
  component: BrandPage
})
