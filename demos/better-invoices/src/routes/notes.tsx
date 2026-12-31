import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle
} from "@buildkitgg/shadcn"
import { Form, FormError, TextareaField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm } from "@tanstack/react-form"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { z } from "zod"
import { formatTime } from "../format"
import { listNotes } from "../notes.functions"
import { requireOrganization } from "../require-organization"
import { toSignIn } from "../sign-in-redirect"
import { SubmitButton } from "../submit-button"

export const Route = createFileRoute("/notes")({
  loader: async ({ parentMatchPromise, location }) => {
    await requireOrganization({ parentMatchPromise, location })
    const notes = await listNotes()
    if (!notes) {
      throw toSignIn(location)
    }
    return notes
  },
  head: () => ({ meta: [{ title: "Notes – Better Invoices" }] }),
  component: Notes
})

interface ErrorBody {
  error?: { message?: string; issues?: { message?: string }[] }
}

/** Adds a note through the feature's HTTP route, and returns the reason when it fails. */
async function addNote(text: string): Promise<string | null> {
  const response = await fetch("/api/apps/notes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text })
  }).catch(() => null)
  if (!response) {
    return "The note couldn't be added. Check your connection and try again."
  }
  if (response.ok) {
    return null
  }
  const body = (await response.json().catch(() => ({}))) as ErrorBody
  return body.error?.issues?.[0]?.message ?? body.error?.message ?? "The note couldn't be added."
}

function Notes() {
  const notes = Route.useLoaderData()
  const router = useRouter()
  const form = useForm({
    defaultValues: { text: "" },
    validators: { onSubmitAsync: async ({ value }) => addNote(value.text) },
    onSubmit: async ({ formApi }) => {
      formApi.reset()
      await router.invalidate()
    }
  })

  return (
    <div className="narrow">
      <div className="page-head">
        <div>
          <h1>Notes</h1>
          <p>
            A tiny Better Apps feature. The list loads through a server function, and the form posts to the feature’s
            HTTP route.
          </p>
        </div>
      </div>
      <div className="stack">
        <Card>
          <CardContent>
            <Form form={form} className="stack">
              <TextareaField
                form={form}
                name="text"
                label="New note"
                rows={3}
                maxLength={500}
                required
                validators={{ onSubmit: z.string().trim().min(1, "Write a note first.") }}
              />
              <FormError form={form} />
              <div>
                <SubmitButton form={form} busy="Adding note">
                  Add note
                </SubmitButton>
              </div>
            </Form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Recent notes</h2>
            </CardTitle>
            <CardDescription>The 20 newest, from everyone in your organization.</CardDescription>
          </CardHeader>
          <CardContent>
            {notes.length === 0 ? (
              <p className="muted">No notes yet. Add the first one above.</p>
            ) : (
              <ul className="notes">
                {notes.map((note) => (
                  <li key={note.id}>
                    <Item variant="outline">
                      <ItemContent>
                        <ItemTitle>{note.authorName ?? "Unknown author"}</ItemTitle>
                        <p className="comment-body">{note.text}</p>
                        <ItemDescription>
                          <time dateTime={note.createdAt.toISOString()}>{formatTime(note.createdAt)}</time>
                        </ItemDescription>
                      </ItemContent>
                    </Item>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
