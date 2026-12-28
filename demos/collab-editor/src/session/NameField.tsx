import { InputField, type FormWithValues } from "@buildkitgg/shadcn-tanstack-form"
import { z } from "zod"

interface NameFieldProps {
  form: FormWithValues<{ name: string }>
}

/** The name everyone else in a space sees. */
export function NameField({ form }: NameFieldProps) {
  return (
    <InputField
      form={form}
      name="name"
      label="Your name"
      autoComplete="name"
      maxLength={60}
      required
      validators={{ onSubmit: z.string().min(1, "Enter your name.") }}
    />
  )
}
