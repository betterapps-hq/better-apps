import { InputField, type FormWithValues } from "@buildkitgg/shadcn-tanstack-form"
import { z } from "zod"

interface NewPasswordFieldProps {
  form: FormWithValues<{ password: string }>
  label: string
}

const passwordRule = z.string().min(8, {
  error: ({ input }) => (input ? "Use at least 8 characters." : "Choose a password.")
})

export function NewPasswordField({ form, label }: NewPasswordFieldProps) {
  return (
    <InputField
      form={form}
      name="password"
      label={label}
      type="password"
      autoComplete="new-password"
      maxLength={128}
      hint="At least 8 characters."
      required
      validators={{ onSubmit: passwordRule }}
    />
  )
}
