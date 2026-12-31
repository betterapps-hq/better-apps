import { InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm } from "@tanstack/react-form"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { z } from "zod"
import { getAccount } from "../session/account.functions"
import { EntryForm } from "../session/EntryForm"
import { EntryFrame } from "../session/EntryFrame"
import { failureOf } from "../session/failureOf"
import { SubmitButton } from "../session/SubmitButton"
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
  const form = useForm({
    defaultValues: { name: "" },
    validators: {
      onSubmitAsync: ({ value }) =>
        failureOf(async () => {
          const outcome = await createSpace({ data: value })
          return outcome.ok ? null : outcome.message
        })
    },
    onSubmit: () => window.location.assign("/")
  })
  return (
    <EntryFrame
      title="Start a space"
      about="A space holds the pages you write together. Everyone you invite sees all of them."
    >
      <EntryForm form={form}>
        <InputField
          form={form}
          name="name"
          label="Name"
          hint="Such as a project, an event or a team."
          maxLength={60}
          required
          validators={{ onSubmit: z.string().min(1, "Enter a name.") }}
        />
        <SubmitButton form={form} busy="Starting…">
          Start space
        </SubmitButton>
        {hasSpace && (
          <p className="entry-switch">
            <Link to="/" className="text-link">
              Back to your pages
            </Link>
          </p>
        )}
      </EntryForm>
    </EntryFrame>
  )
}
