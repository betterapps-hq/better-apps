import { buttonVariants } from "@buildkitgg/shadcn"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Logo } from "../components/Logo"
import { getInvitation } from "../join/join.functions"
import { JoinButtons } from "../join/JoinButtons"
import { joinTeam } from "../join/joinTeam"
import { OtherAccount } from "../join/OtherAccount"
import { count } from "../lib/words"
import { getViewer } from "../session/viewer.functions"
import { AccountFields } from "../start/AccountFields"
import { StartFrame } from "../start/StartFrame"

export const Route = createFileRoute("/join/$invitationId")({
  loader: async ({ params }) => {
    const [invitation, viewer] = await Promise.all([getInvitation({ data: params }), getViewer()])
    return { invitation, signedIn: viewer?.email ?? null }
  },
  head: () => ({ meta: [{ title: "Join a team | Better Forms" }, { name: "robots", content: "noindex" }] }),
  component: Join
})

/** Where an invitation's link leads. Someone without an account makes one right here. */
function Join() {
  const { invitation, signedIn } = Route.useLoaderData()
  if (!invitation) {
    return (
      <StartFrame
        title="This invitation doesn’t work anymore"
        about="It was used or canceled, or it’s more than 7 days old. Ask whoever sent it for a new one."
      >
        <Link
          to="/"
          className={buttonVariants({ variant: "outline", className: "button-line button-wide button-big" })}
        >
          Go to Better Forms
        </Link>
      </StartFrame>
    )
  }
  const { id, email, from, organization, people, forms } = invitation
  return (
    <StartFrame
      title={`Join ${organization.name}`}
      about={`${from} invited you to make forms and read answers with the team.`}
    >
      <div className="joining">
        <Logo {...organization} />
        <span className="stack">
          <strong>{organization.name}</strong>
          <span className="muted small">
            {count(people, "person", "people")}, {count(forms, "form")}
          </span>
        </span>
      </div>
      {signedIn === null && (
        <>
          <AccountFields
            email={email}
            action="Join the team"
            busy="Joining the team"
            by="By joining"
            onMade={() => joinTeam(id)}
          />
          <p className="muted">
            Already have an account?{" "}
            <Link to="/sign-in" search={{ redirect: `/join/${id}` }} className="text-link">
              Sign in
            </Link>
          </p>
        </>
      )}
      {signedIn === email && <JoinButtons invitationId={id} email={email} />}
      {signedIn !== null && signedIn !== email && <OtherAccount invited={email} signedIn={signedIn} />}
    </StartFrame>
  )
}
