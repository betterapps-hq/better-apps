import { Button } from "@buildkitgg/shadcn"
import type { FormWithValues } from "@buildkitgg/shadcn-tanstack-form"
import { useStore, type AnyFormApi } from "@tanstack/react-form"
import { Face } from "../people/Face"
import { inkAt } from "../people/inks"

interface DemoAccountsProps {
  /** The form for signing in. */
  form: AnyFormApi & FormWithValues<{ email: string; password: string }>
  people: readonly { name: string; email: string }[]
  /** The one they all have. */
  password: string
}

/** Sample accounts to come in as with one press, which fills in the form and sends it. */
export function DemoAccounts({ form, people, password }: DemoAccountsProps) {
  const isBusy = useStore(form.store, ({ isSubmitting, isSubmitSuccessful }) => isSubmitting || isSubmitSuccessful)
  return (
    <section className="demo-accounts" aria-labelledby="demo-accounts">
      <h2 id="demo-accounts" className="ruled">
        Or come in as
      </h2>
      <ul>
        {people.map(({ name, email }, place) => (
          <li key={email}>
            <Button
              type="submit"
              form={form.formId}
              variant="outline"
              aria-disabled={isBusy}
              onClick={(event) => {
                if (isBusy) {
                  event.preventDefault()
                  return
                }
                form.setFieldValue("email", email)
                form.setFieldValue("password", password)
              }}
            >
              <Face person={{ userId: null, name }} ink={inkAt(place)} size="sm" />
              {name}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
