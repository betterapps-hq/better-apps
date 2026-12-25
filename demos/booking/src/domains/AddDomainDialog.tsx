import type { DomainList } from "@better-apps/domains/react"
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldLabel,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
  RadioGroup,
  RadioGroupItem
} from "@buildkitgg/shadcn"
import { useId, useState, type FormEvent } from "react"
import { attempt } from "../lib/attempt"
import { useAction } from "../lib/useAction"
import type { StudioDomains } from "./useStudioDomains"

interface AddDomainDialogProps {
  list: DomainList
  add: StudioDomains["add"]
  onClose: () => void
}

/** Adds a domain the organization owns, or its free address. */
export function AddDomainDialog({ list, add, onClose }: AddDomainDialogProps) {
  const id = useId()
  const { isBusy, run } = useAction()
  const [kind, setKind] = useState<"custom" | "subdomain">("custom")
  const [hostname, setHostname] = useState("")
  const [label, setLabel] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { subdomainZone } = list
  const free = list.domains.find((domain) => domain.kind === "subdomain")

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    const added = await run(() => attempt(add(kind === "custom" ? { kind, hostname } : { kind, label })), {
      done: kind === "custom" ? "Your domain is added" : `${label}.${subdomainZone} is ready`,
      onRefused: setError
    })
    if (added) {
      onClose()
    }
  }

  const fieldError = error && (
    <FieldError id={`${id}-error`} role="alert">
      {error}
    </FieldError>
  )
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="domain-dialog">
        <DialogHeader>
          <DialogTitle>Add a domain</DialogTitle>
          <DialogDescription>
            {kind === "custom" ? "Next, we’ll show you the DNS records to add." : "It’s ready as soon as you add it."}
          </DialogDescription>
        </DialogHeader>
        <form className="stack gap-6" onSubmit={(event) => void handleSubmit(event)}>
          <RadioGroup
            className="stack gap-3"
            aria-label="Kind of domain"
            value={kind}
            onValueChange={(next) => {
              setKind(next as typeof kind)
              setError(null)
            }}
          >
            <div className="option domain-option">
              <label className="domain-kind" htmlFor={`${id}-custom-choice`}>
                <RadioGroupItem
                  id={`${id}-custom-choice`}
                  value="custom"
                  aria-labelledby={`${id}-custom`}
                  aria-describedby={`${id}-custom-about`}
                />
                <span className="option-text">
                  <strong id={`${id}-custom`}>A domain you own</strong>
                  <span id={`${id}-custom-about`} className="muted">
                    Such as book.example.com
                  </span>
                </span>
              </label>
              {kind === "custom" && (
                <Field data-invalid={error ? true : undefined}>
                  <FieldLabel htmlFor={`${id}-hostname`}>Domain</FieldLabel>
                  <Input
                    id={`${id}-hostname`}
                    required
                    placeholder="book.example.com"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={hostname}
                    onChange={(event) => setHostname(event.target.value)}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                  />
                  {fieldError}
                </Field>
              )}
            </div>
            {subdomainZone && (
              <div className="option domain-option">
                <label className="domain-kind" htmlFor={`${id}-free-choice`}>
                  <RadioGroupItem
                    id={`${id}-free-choice`}
                    value="subdomain"
                    disabled={free !== undefined}
                    aria-labelledby={`${id}-free`}
                    aria-describedby={`${id}-free-about`}
                  />
                  <span className="option-text">
                    <strong id={`${id}-free`}>A free address</strong>
                    <span id={`${id}-free-about`} className="muted">
                      {free
                        ? `You already have ${free.hostname}. Remove it to use another.`
                        : `A name of yours before .${subdomainZone}`}
                    </span>
                  </span>
                </label>
                {kind === "subdomain" && (
                  <Field data-invalid={error ? true : undefined}>
                    <FieldLabel htmlFor={`${id}-label`}>Name</FieldLabel>
                    <InputGroup>
                      <InputGroupInput
                        id={`${id}-label`}
                        required
                        placeholder="hollis-street"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={label}
                        onChange={(event) => setLabel(event.target.value)}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${id}-error` : undefined}
                      />
                      <InputGroupAddon align="inline-end">
                        <InputGroupText>.{subdomainZone}</InputGroupText>
                      </InputGroupAddon>
                    </InputGroup>
                    {fieldError}
                  </Field>
                )}
              </div>
            )}
          </RadioGroup>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" aria-disabled={isBusy}>
              Add domain
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
