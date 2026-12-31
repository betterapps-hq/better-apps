import { InputField, type FormWithValues } from "@buildkitgg/shadcn-tanstack-form"
import { z } from "zod"

interface EmailFieldProps {
  form: FormWithValues<{ email: string }>
}

const emailRule = z.email({
  error: ({ input }) => (input ? "Enter an email address, such as alex@example.com." : "Enter your email.")
})

/** The email address someone signs in with. */
export function EmailField({ form }: EmailFieldProps) {
  return (
    <InputField
      form={form}
      name="email"
      label="Email"
      type="email"
      autoComplete="username"
      required
      validators={{ onSubmit: emailRule }}
    />
  )
}
