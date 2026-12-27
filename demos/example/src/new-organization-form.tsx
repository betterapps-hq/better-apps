import { Form, FormError, InputField } from "@buildkitgg/shadcn-tanstack-form"
import { useForm } from "@tanstack/react-form"
import type { ReactNode } from "react"
import { z } from "zod"
import { createOrganization } from "./create-organization"
import { leaveFor } from "./leave-for"
import { SubmitButton } from "./submit-button"

interface NewOrganizationFormProps {
  /** Lays out the button that creates it, such as beside one that cancels. */
  children(submit: ReactNode): ReactNode
}

/** Asks for a name, then makes the organization and opens it. */
export function NewOrganizationForm({ children }: NewOrganizationFormProps) {
  const form = useForm({
    defaultValues: { name: "" },
    validators: {
      onSubmitAsync: async ({ value }) => {
        try {
          await createOrganization(value.name.trim())
          return undefined
        } catch (caught) {
          return caught instanceof Error ? caught.message : "Try again in a moment."
        }
      }
    },
    onSubmit: async () => leaveFor("/invoices")
  })

  return (
    <Form form={form} className="stack">
      <InputField
        form={form}
        name="name"
        label="Name"
        hint="Customers see it on your invoices."
        autoComplete="organization"
        maxLength={80}
        required
        validators={{ onSubmit: z.string().trim().min(1, "Enter a name.") }}
      />
      <FormError form={form} />
      {children(
        <SubmitButton form={form} busy="Creating">
          Create organization
        </SubmitButton>
      )}
    </Form>
  )
}
