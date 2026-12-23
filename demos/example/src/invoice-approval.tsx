import type { RunPerson, RunStatus } from "@better-apps/approval-workflows"
import { createWorkflowHooks } from "@better-apps/approval-workflows/react"
import {
  Avatar,
  AvatarFallback,
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  Spinner,
  Textarea,
  toast
} from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { CheckIcon, SendIcon, Undo2Icon, XIcon } from "lucide-react"
import { useId, useRef, useState } from "react"
import { initials } from "./app-shell"
import type { App } from "./app-types"
import { approvalOf } from "./approval"
import type { Invoice } from "./db/schema"
import { formatMoney, formatTime } from "./format"
import { modals } from "./ui"
import { useViewer } from "./viewer"

const { useInvoiceApproval, useFlowPreview, useRunStatuses, useWorkflowInbox } = createWorkflowHooks<App>()

export { useInvoiceApproval }

type Approval = ReturnType<typeof useInvoiceApproval>
type Run = NonNullable<Approval["run"]>
type Response = Run["steps"][number]["responses"][number]

/** Where an invoice's approval stands, for its label. */
type Standing = "needed" | "review" | "changes" | "approved" | "rejected"

const standingLabels: Record<Standing, string> = {
  needed: "Needs approval",
  review: "In review",
  changes: "Changes requested",
  approved: "Approved",
  rejected: "Rejected"
}

/** The step a run goes back to when someone asks for changes, which waits on whoever asked for approval. */
const isBackWithStarter = (run: Run) => run.step?.key === "starter"

const whoAskedForChanges = (run: Run) =>
  run.steps.flatMap((step) => step.responses).findLast(({ decision }) => decision === "changes")?.person ?? null

function standingOf(state: Run["state"] | undefined): Standing {
  switch (state) {
    case "running":
      return "review"
    case "approved":
    case "rejected":
      return state
    default:
      return "needed"
  }
}

/** An approval's standing in words, with a color that only reinforces them. */
function StandingLabel({ standing }: { standing: Standing }) {
  return <span className={`status approval-${standing}`}>{standingLabels[standing]}</span>
}

/** How each draft's approval stands, by the invoice's id, once it's loaded. */
export function useDraftStatuses(invoices: readonly Invoice[]) {
  const drafts = invoices.filter((invoice) => invoice.status === "draft")
  const { statuses } = useRunStatuses(drafts.map((invoice) => approvalOf(invoice.id)))
  return new Map(drafts.map((invoice, index) => [invoice.id, statuses[index] ?? null]))
}

/** How a draft's approval stands, under its status in the list. */
export function DraftStanding({ status }: { status: RunStatus | null }) {
  return status && <span className="draft-standing">{standingLabels[standingOf(status.latest?.state)]}</span>
}

const nameOf = (person: RunPerson | null) => person?.name ?? "Someone"

/** Names in a list, such as "Grace Hopper or Ada Lovelace". British English, as the app's copy lists things. */
const anyOf = (people: readonly RunPerson[]) =>
  new Intl.ListFormat("en-GB", { type: "disjunction" }).format(people.map(nameOf))

const decisionWords: Record<Response["decision"], string> = {
  approve: "approved it",
  reject: "rejected it",
  changes: "asked for changes",
  abstain: "stepped aside"
}

interface Moment {
  id: string
  person: RunPerson | null
  did: string
  note: string | null
  at: Date
}

/** What has happened so far: who asked for approval, then what each person said, in order. */
function momentsOf(run: Run): Moment[] {
  const asked = { id: run.id, person: run.starter, did: "asked for approval", note: null, at: run.startedAt }
  const said = run.steps.flatMap((step) =>
    step.responses.map((response) => ({
      id: response.id,
      person: response.person,
      did: step.key === "starter" ? "asked again" : decisionWords[response.decision],
      note: response.note,
      at: response.createdAt
    }))
  )
  return [asked, ...said]
}

function Moments({ run }: { run: Run }) {
  return (
    <ol className="approval-moments" aria-label="What has happened">
      {momentsOf(run).map(({ id, person, did, note, at }) => (
        <li key={id} className="comment">
          <Avatar size="sm">
            <AvatarFallback>{initials(person?.name)}</AvatarFallback>
          </Avatar>
          <p className="comment-meta">
            <span>
              <span className="author">{nameOf(person)}</span> {did}
            </span>
            <time dateTime={at.toISOString()}>{formatTime(at)}</time>
          </p>
          {note && <p className="comment-body">{note}</p>}
        </li>
      ))}
    </ol>
  )
}

/** Who the approval waits on now, or how it ended when nobody's answer says so. */
function WhatNext({ run, isYours }: { run: Run; isYours: boolean }) {
  if (run.state === "cancelled") {
    return <p className="muted">The request was withdrawn.</p>
  }
  if (run.state !== "running" || !run.step) {
    return null
  }
  const people = run.step.waitingOn?.people ?? []
  if (isYours) {
    return <p>{isBackWithStarter(run) ? "It’s back with you. Ask again when it’s ready." : "Waiting for you."}</p>
  }
  return (
    <p className="muted">{people.length > 0 ? `Waiting for ${anyOf(people)}.` : "There’s nobody to approve it."}</p>
  )
}

interface AskProps {
  approval: Approval
  invoiceId: string
  busy: boolean
  onAsk(): void
}

/** Asks for approval, and says who it goes to before anyone's asked. */
function Ask({ approval, invoiceId, busy, onAsk }: AskProps) {
  const { preview } = useFlowPreview(approvalOf(invoiceId))
  const steps = preview?.steps.filter((step) => !step.isPassedOver) ?? []
  return (
    <>
      <p>
        This invoice needs approval before it can be sent.
        {steps.length > 0 && ` It goes to ${steps.map((step) => anyOf(step.people)).join(", then ")}.`}
      </p>
      <div className="approval-actions">
        <Button aria-disabled={busy} onClick={onAsk}>
          <SendIcon />
          {approval.run ? "Ask again" : "Ask for approval"}
        </Button>
      </div>
    </>
  )
}

interface RespondProps {
  busy: boolean
  /** Whether it's back with whoever asked for approval, who can only ask again. */
  askingAgain: boolean
  onRespond(name: "approve" | "requestChanges" | "reject", note: string): void
}

/** A note, and the answers someone can give. */
function Respond({ busy, askingAgain, onRespond }: RespondProps) {
  const id = useId()
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const [note, setNote] = useState("")
  const [isMissing, setIsMissing] = useState(false)

  function respond(name: "approve" | "requestChanges" | "reject") {
    if (busy) {
      return
    }
    if (name !== "approve" && !note.trim()) {
      setIsMissing(true)
      noteRef.current?.focus()
      return
    }
    onRespond(name, note)
  }

  return (
    <>
      <Field data-invalid={isMissing || undefined}>
        <FieldLabel htmlFor={id}>Note</FieldLabel>
        <Textarea
          id={id}
          ref={noteRef}
          maxLength={2000}
          value={note}
          aria-invalid={isMissing || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            setNote(event.target.value)
            setIsMissing(false)
          }}
        />
        <FieldDescription id={`${id}-hint`} className={isMissing ? "form-error" : undefined}>
          {isMissing && "Add a note that says why."}
          {!isMissing && (askingAgain ? "Optional." : "Optional, unless you ask for changes or reject it.")}
        </FieldDescription>
      </Field>
      <div className="approval-actions">
        <Button aria-disabled={busy} onClick={() => respond("approve")}>
          {askingAgain ? <SendIcon /> : <CheckIcon />}
          {askingAgain ? "Ask again" : "Approve"}
        </Button>
        {!askingAgain && (
          <>
            <Button variant="outline" aria-disabled={busy} onClick={() => respond("requestChanges")}>
              <Undo2Icon />
              Ask for changes
            </Button>
            <Button variant="outline" aria-disabled={busy} onClick={() => respond("reject")}>
              <XIcon />
              Reject
            </Button>
          </>
        )}
      </div>
    </>
  )
}

/**
 * An invoice's approval: who it waits on, what each person said, and what the viewer can do about it. A draft always
 * shows it, since it can't be sent without one. Any other invoice shows it when it had one.
 */
export function ApprovalPanel({ invoice }: { invoice: Invoice }) {
  const signedIn = useViewer()
  const approval = useInvoiceApproval(approvalOf(invoice.id))
  const { run, viewer, state, error, writeError } = approval
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState(false)
  const isDraft = invoice.status === "draft"
  const isOpen = run?.state === "running"

  if (!isDraft && !run) {
    return null
  }

  /** Makes a change, then says so and moves focus to the heading, since the buttons may be gone. */
  async function send(write: () => Promise<Run | null>, done: string) {
    if (busy) {
      return
    }
    setBusy(true)
    const written = await write()
    setBusy(false)
    if (written) {
      toast.add({ title: done, timeout: 4000 })
      headingRef.current?.focus()
    }
  }

  async function withdraw() {
    const confirmed = await modals.confirm({
      title: `Withdraw the request to approve ${invoice.number}?`,
      description: "Any approvals so far won’t count. You can ask again later.",
      confirmLabel: "Withdraw request"
    })
    if (confirmed) {
      await send(async () => approval.cancel(), "Request withdrawn")
    }
  }

  // The owner can too, such as when nobody answers. When it's waiting on them, they answer it instead.
  const isMine = signedIn !== null && run?.starter?.userId === signedIn.id
  const canWithdraw = isOpen && (isMine || (viewer.canManage && !viewer.canRespond))
  const doneWords = {
    approve: run && isBackWithStarter(run) ? "Asked for approval again" : `${invoice.number} approved`,
    requestChanges: "Asked for changes",
    reject: `${invoice.number} rejected`
  }

  return (
    <section className="approval" aria-labelledby="approval-title">
      <div className="panel-head">
        <h2 id="approval-title" ref={headingRef} tabIndex={-1}>
          Approval
        </h2>
        {state === "ready" && (
          <StandingLabel standing={run && isOpen && isBackWithStarter(run) ? "changes" : standingOf(run?.state)} />
        )}
      </div>
      {state === "loading" && !run && (
        <p className="muted">
          <Spinner /> Loading the approval
        </p>
      )}
      {state === "error" && (
        <div className="stack" role="alert">
          <p className="form-error">The approval couldn’t load. {error?.message}</p>
          <div>
            <Button variant="outline" size="sm" onClick={() => void approval.refresh()}>
              Try again
            </Button>
          </div>
        </div>
      )}
      {run && <Moments run={run} />}
      {run && <WhatNext run={run} isYours={viewer.canRespond} />}
      {isOpen && viewer.canRespond && (
        <Respond
          // A note is for one step, so the next one starts empty.
          key={run.step?.id}
          busy={busy}
          askingAgain={isBackWithStarter(run)}
          onRespond={(name, note) => void send(async () => approval[name]({ note }), doneWords[name])}
        />
      )}
      {isDraft && viewer.canStart && run?.state !== "approved" && (
        <Ask
          approval={approval}
          invoiceId={invoice.id}
          busy={busy}
          onAsk={() => void send(async () => approval.start(), "Asked for approval")}
        />
      )}
      {writeError && (
        <p className="form-error" role="alert">
          {writeError.message}
        </p>
      )}
      {canWithdraw && (
        <div className="approval-actions">
          <Button variant="outline" aria-disabled={busy} onClick={() => void withdraw()}>
            Withdraw request
          </Button>
        </div>
      )}
    </section>
  )
}

/** The invoices waiting on the viewer, each linking to where they can answer. Nothing when there are none. */
export function ApprovalInbox({ invoices }: { invoices: readonly Invoice[] }) {
  const { items } = useWorkflowInbox()
  const waiting = items.flatMap(({ run }) => {
    const invoice = invoices.find(({ id }) => id === run.subjectId)
    return invoice ? [{ run, invoice }] : []
  })
  if (waiting.length === 0) {
    return null
  }
  return (
    <section className="approval-inbox" aria-labelledby="inbox-title">
      <h2 id="inbox-title">Waiting for you</h2>
      <ItemGroup>
        {waiting.map(({ run, invoice }) => (
          <Item
            key={run.id}
            variant="outline"
            size="sm"
            render={<Link to="/invoices/$invoiceId" params={{ invoiceId: invoice.id }} />}
          >
            <ItemContent>
              <ItemTitle>
                {invoice.number}, {invoice.customer}, {formatMoney(invoice.amount, invoice.currency)}
              </ItemTitle>
              <ItemDescription>
                {isBackWithStarter(run)
                  ? `${nameOf(whoAskedForChanges(run))} asked you for changes.`
                  : `${nameOf(run.starter)} asked for your approval.`}
              </ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
    </section>
  )
}
