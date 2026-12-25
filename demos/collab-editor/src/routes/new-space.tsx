import { FieldGroup } from "@buildkitgg/shadcn"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { useState } from "react"
import { TextField } from "../components/TextField"
import { getAccount } from "../session/account.functions"
import { EntryFrame } from "../session/EntryFrame"
import { SubmitButton } from "../session/SubmitButton"
import { useSubmit } from "../session/useSubmit"
import { createSpace, getSpace } from "../spaces/spaces.functions"

export const Route = createFileRoute("/new-space")({
  loader: async () => {
    const account = await getAccount()
    if (!account) {
      throw redirect({ to: "/sign-in", search: { redirect: "/new-space" } })
    }
    if (account.isGuest) {
      throw redirect({ to: "/sign-up", search: { redirect: "/new-space" } })
    }
    return { hasSpace: (await getSpace()).state === "in" }
  },
  head: () => ({ meta: [{ title: "Start a space | Better Pages" }] }),
  component: NewSpace
})

function NewSpace() {
  const { hasSpace } = Route.useLoaderData()
  const [name, setName] = useState("")
  const { error, isBusy, onSubmit } = useSubmit()
  const create = async () => {
    const outcome = await createSpace({ data: { name } })
    return outcome.ok ? null : outcome.message
  }
  return (
    <EntryFrame
      title="Start a space"
      about="A space holds the pages you write together. Everyone you invite sees all of them."
    >
      <form onSubmit={onSubmit(create, () => window.location.assign("/"))}>
        <FieldGroup>
          <TextField
            label="Name"
            hint="Such as a project, an event or a team."
            maxLength={60}
            required
            value={name}
            onChange={setName}
          />
          <SubmitButton isBusy={isBusy} error={error}>
            {isBusy ? "Starting…" : "Start space"}
          </SubmitButton>
          {hasSpace && (
            <p className="entry-switch">
              <Link to="/" className="text-link">
                Back to your pages
              </Link>
            </p>
          )}
        </FieldGroup>
      </form>
    </EntryFrame>
  )
}
