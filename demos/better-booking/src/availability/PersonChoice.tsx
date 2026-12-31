import { useNavigate } from "@tanstack/react-router"
import { Choice } from "../components/Choice"
import { useViewer } from "../session/useViewer"

/** Whose hours to look at. */
export function PersonChoice({ userId }: { userId: string }) {
  const { id: viewerId, people } = useViewer()
  const navigate = useNavigate()
  return (
    <Choice
      label="Whose hours"
      className="availability-person"
      items={people.map(({ id, name }) => ({ value: id, label: name }))}
      value={userId}
      onChange={(next) =>
        void navigate({ to: "/availability", search: { person: next === viewerId ? undefined : next } })
      }
    />
  )
}
