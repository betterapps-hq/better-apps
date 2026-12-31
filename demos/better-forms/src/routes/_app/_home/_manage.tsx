import { createFileRoute, Navigate, Outlet } from "@tanstack/react-router"
import { getExample } from "../../../organization/organization.functions"
import { useViewer } from "../../../session/useViewer"

/** What only the people who run an organization change: its domains, settings and brand. */
export const Route = createFileRoute("/_app/_home/_manage")({
  loader: () => getExample(),
  component: Manage
})

function Manage() {
  const { isManager } = useViewer()
  return isManager ? <Outlet /> : <Navigate to="/" replace />
}
