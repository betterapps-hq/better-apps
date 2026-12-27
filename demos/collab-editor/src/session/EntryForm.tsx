import { FieldGroup } from "@buildkitgg/shadcn"
import { Form, type FormProps } from "@buildkitgg/shadcn-tanstack-form"

type EntryFormProps = Pick<FormProps, "form" | "children">

/**
 * A form on a page outside the spaces, with its fields under each other. They're checked when it's sent, and not when
 * someone leaves one: words that appear then would move the link they're about to press.
 */
export function EntryForm({ form, children }: EntryFormProps) {
  // Until the page is ready the browser sends the form itself. As a post, that keeps a password out of the address.
  return (
    <Form form={form} id={form.formId} method="post">
      <FieldGroup>{children}</FieldGroup>
    </Form>
  )
}
