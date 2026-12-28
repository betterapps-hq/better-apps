import type { DomainList, NewDomain } from "@better-apps/domains/react"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  RadioGroup,
  RadioGroupItem
} from "@buildkitgg/shadcn"
import { useId, useRef } from "react"
import { checkGiven } from "../forms/checks"
import { useAppForm } from "../forms/useAppForm"
import { useAction } from "../lib/useAction"

interface AddDomainDialogProps {
  list: DomainList
  add: (domain: NewDomain) => Promise<unknown>
  onClose: () => void
}

type Kind = NewDomain["kind"]

/** Adds a domain the organization owns, or its free address. */
export function AddDomainDialog({ list, add, onClose }: AddDomainDialogProps) {
  const { writeError, run } = useAction()
  const { subdomainZone } = list
  const free = list.domains.find((domain) => domain.kind === "subdomain")
  const address = useRef<HTMLInputElement>(null)
  const form = useAppForm({
    onSubmitInvalid: () => address.current?.focus(),
    defaultValues: { kind: "custom" as Kind, hostname: "", label: "" },
    onSubmit: async ({ value: { kind, hostname, label } }) => {
      const isAdded = await run(
        () => add(kind === "custom" ? { kind, hostname } : { kind, label }),
        kind === "custom" ? "Your domain is added" : `${label}.${subdomainZone} is ready`
      )
      if (isAdded) {
        onClose()
      }
    }
  })
  const error = writeError?.message

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="domain-dialog">
        <form.AppForm>
          <form.Form className="stack gap-6">
            <form.Subscribe selector={({ values }) => values.kind}>
              {(kind) => (
                <>
                  <DialogHeader>
                    <DialogTitle>Add a domain</DialogTitle>
                    <DialogDescription>
                      {kind === "custom"
                        ? "Next, we’ll show you the DNS records to add."
                        : "It’s ready as soon as you add it."}
                    </DialogDescription>
                  </DialogHeader>
                  <RadioGroup
                    className="stack gap-3"
                    aria-label="Kind of domain"
                    value={kind}
                    onValueChange={(next) => form.setFieldValue("kind", next as Kind)}
                  >
                    <div className="option domain-option">
                      <KindChoice kind="custom" title="A domain you own" about="Such as book.example.com" />
                      {kind === "custom" && (
                        <form.AppField name="hostname" validators={{ onSubmit: checkGiven("Enter your domain.") }}>
                          {({ Address }) => (
                            <Address
                              ref={address}
                              label="Domain"
                              placeholder="book.example.com"
                              required
                              error={error}
                            />
                          )}
                        </form.AppField>
                      )}
                    </div>
                    {subdomainZone && (
                      <div className="option domain-option">
                        <KindChoice
                          kind="subdomain"
                          title="A free address"
                          about={
                            free
                              ? `You already have ${free.hostname}. Remove it to use another.`
                              : `A name of yours before .${subdomainZone}`
                          }
                          isDisabled={free !== undefined}
                        />
                        {kind === "subdomain" && (
                          <form.AppField
                            name="label"
                            validators={{ onSubmit: checkGiven("Enter a name for the address.") }}
                          >
                            {({ Address }) => (
                              <Address
                                ref={address}
                                label="Name"
                                placeholder="hollis-street"
                                after={`.${subdomainZone}`}
                                required
                                error={error}
                              />
                            )}
                          </form.AppField>
                        )}
                      </div>
                    )}
                  </RadioGroup>
                </>
              )}
            </form.Subscribe>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <form.Submit>Add domain</form.Submit>
            </DialogFooter>
          </form.Form>
        </form.AppForm>
      </DialogContent>
    </Dialog>
  )
}

interface KindChoiceProps {
  kind: Kind
  title: string
  about: string
  isDisabled?: boolean
}

function KindChoice({ kind, title, about, isDisabled }: KindChoiceProps) {
  const id = useId()
  return (
    <label className="domain-kind" htmlFor={id}>
      <RadioGroupItem
        id={id}
        value={kind}
        disabled={isDisabled}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-about`}
      />
      <span className="option-text">
        <strong id={`${id}-title`}>{title}</strong>
        <span id={`${id}-about`} className="muted">
          {about}
        </span>
      </span>
    </label>
  )
}
