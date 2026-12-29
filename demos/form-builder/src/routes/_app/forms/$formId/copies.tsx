import { createFileRoute, Navigate, Outlet } from "@tanstack/react-router"
import { useViewer } from "../../../../session/useViewer"

/** Who gets copies of a form's answers, which only the people who run an organization choose. */
export const Route = createFileRoute("/_app/forms/$formId/copies")({
  component: Copies
})

function Copies() {
  const { formId } = Route.useParams()
  const { isManager } = useViewer()
  return isManager ? <Outlet /> : <Navigate to="/forms/$formId/questions" params={{ formId }} replace />
}
