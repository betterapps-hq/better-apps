import { createFileRoute } from "@tanstack/react-router"
import { SettingsPage } from "../../../../organization/SettingsPage"

export const Route = createFileRoute("/_app/_home/_manage/settings")({
  head: () => ({ meta: [{ title: "Organization settings | Better Forms" }] }),
  component: SettingsPage
})
