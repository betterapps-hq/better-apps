import { createFileRoute } from "@tanstack/react-router"
import { DeadLink } from "../../join/DeadLink"
import { JoinScreen } from "../../join/JoinScreen"
import { getJoinDetails } from "../../spaces/spaces.functions"

/** Where a space's invite link leads. */
export const Route = createFileRoute("/join/$spaceId")({
  loader: async ({ params }) => getJoinDetails({ data: { spaceId: params.spaceId } }),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData ? `Join ${loaderData.space.name} | Better Pages` : "Better Pages" }]
  }),
  component: Join
})

function Join() {
  const details = Route.useLoaderData()
  return details ? <JoinScreen details={details} /> : <DeadLink />
}
