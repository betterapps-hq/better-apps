import { titleOf } from "../pages/page"
import { Face } from "../people/Face"
import type { Member } from "../spaces/members.server"
import { roleNames } from "../spaces/roles"
import { useSpace } from "../spaces/useSpace"
import { useSpaceRoom } from "../spaces/useSpaceRoom"
import { placeIn } from "./placeIn"
import { RoleMenu } from "./RoleMenu"

interface PersonRowProps {
  person: Member
}

/** Someone in the space, where they are in it, and what they may do. Only whoever started it can change that. */
export function PersonRow({ person }: PersonRowProps) {
  const { viewer, pages } = useSpace()
  const { others } = useSpaceRoom()
  const titleFor = (pageId: string) => {
    const page = pages.find(({ id }) => id === pageId)
    return page ? titleOf(page) : "a page"
  }
  const here = others.find(({ userId }) => userId === person.id)
  const isViewer = person.id === viewer.id
  const place = person.role === "owner" ? "Started this space" : placeIn(person, here, titleFor)
  return (
    <li className="person-row">
      <Face person={{ userId: person.id, name: person.name }} />
      <span className="two-lines">
        <strong>
          {person.name}
          {isViewer && " (you)"}
        </strong>
        <span>{isViewer && person.role !== "owner" ? (person.email ?? "Guest") : place}</span>
      </span>
      {person.role !== "owner" &&
        (viewer.role === "owner" ? (
          <RoleMenu person={person} role={person.role} />
        ) : (
          <span className="quiet">{roleNames[person.role]}</span>
        ))}
    </li>
  )
}
