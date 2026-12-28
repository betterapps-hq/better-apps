import { createFileRoute } from "@tanstack/react-router"
import { getTeam } from "../../../organization/organization.functions"
import { PeoplePage } from "../../../people/PeoplePage"

export const Route = createFileRoute("/_app/_home/people")({
  loader: () => getTeam(),
  head: () => ({ meta: [{ title: "People | Better Forms" }] }),
  component: People
})

function People() {
  return <PeoplePage {...Route.useLoaderData()} />
}
