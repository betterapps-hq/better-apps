import { createWorkflowsClient } from "@better-apps/approval-workflows/client"
import { createWorkflowHooks } from "@better-apps/approval-workflows/react"
import { useThreads } from "@better-apps/comments/react"
import { useBetterApps } from "@better-apps/react"
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldLabel,
  Spinner,
  Textarea,
  toast
} from "@buildkitgg/shadcn"
import { useRouter } from "@tanstack/react-router"
import { useId, useRef, useState, type FormEvent, type RefObject } from "react"
import { activityOfRun, isStarterStep, type Activity } from "./activity"
import type { App, CommentTypes } from "./app-types"
import { approvalOf, ownStep, peopleAsked, type Approvers, type NamedPerson } from "./approval"
import { reasonIdOf } from "./approval-reason"
import type { ApprovalPlan } from "./approvals.functions"
import { StatusLabel } from "./components"
import type { Invoice } from "./db/schema"
import { CommentQuote } from "./invoice-comments"
import type { SummarizedInvoice } from "./invoice-summary"
import { modals } from "./ui"
import { useViewer } from "./viewer"

const { useInvoiceApproval, useFlowPreview, useWorkflowInbox } = createWorkflowHooks<App>()

export { useInvoiceApproval }

type Approval = ReturnType<typeof useInvoiceApproval>
type Run = NonNullable<Approval["run"]>
type Step = Run["steps"][number]
type Response = Step["responses"][number]
type Named = Pick<NamedPerson, "name">

/** Where an invoice's approval stands. */
type Standing = "needed" | "review" | "changes" | "approved" | "rejected"

const standings: Record<Standing, string> = {
  needed: "Needs approval",
  review: "In review",
  changes: "Changes requested",
  approved: "Approved",
  rejected: "Rejected"
}

function standingOf(run: Pick<Run, "state"> & { step?: Pick<Step, "key"> | null }): Standing {
  switch (run.state) {
    case "running":
      return isStarterStep(run.step ?? null) ? "changes" : "review"
    case "approved":
    case "rejected":
      return run.state
    default:
      return "needed"
  }
}

/** How a draft's approval stands, in a list of invoices. It's only a draft until that loads. */
export function DraftStanding({ invoiceId }: { invoiceId: string }) {
  const { run, state } = useInvoiceApproval(approvalOf(invoiceId))
  if (!run && state !== "ready") {
    return <StatusLabel status="draft" />
  }
  const standing = run ? standingOf(run) : "needed"
  return <span className={`status standing-${standing}`}>{standings[standing]}</span>
}

const nameOf = (person: Named | null) => person?.name ?? "Someone"

/** Names to pick one from, such as "Grace Hopper or Ada Lovelace". British English, as the app's copy lists things. */
export const anyOf = (people: readonly (Named | null)[]) =>
  new Intl.ListFormat("en-GB", { type: "disjunction" }).format(new Set(people.map(nameOf)))

/** The same for all of them, such as "Grace Hopper and Ada Lovelace". */
export const allOf = (people: readonly (Named | null)[]) =>
  new Intl.ListFormat("en-GB", { type: "conjunction" }).format(new Set(people.map(nameOf)))

/** What the page loaded with, and any answers given since, without waiting for the page to load again. */
export function useActivity(invoiceId: string, loaded: readonly Activity[]): Activity[] {
  const { run } = useInvoiceApproval(approvalOf(invoiceId))
  const known = new Set(loaded.map(({ id }) => id))
  const since = run ? activityOfRun(run).filter(({ id }) => !known.has(id)) : []
  return [...loaded, ...since].toSorted((a, b) => a.at.getTime() - b.at.getTime())
}

/** The last time someone gave an answer, or `null` when nobody has. */
const lastAnswer = (run: Run, decision: Response["decision"]) =>
  run.steps.flatMap((step) => step.responses).findLast((response) => response.decision === decision) ?? null

/** Someone an invoice waits on: now, or after everyone before them. */
export interface Approver {
  key: string
  people: readonly NamedPerson[]
  /** What they're there for, such as the step's name. */
  detail: string
  isNow: boolean
  tone: `standing-${Standing}`
}

type PlannedSteps = ApprovalPlan["steps"]

/** The steps a request goes through: the open one's, or those it would have if the viewer asked for approval now. */
function useSteps(invoiceId: string, plan: ApprovalPlan | null): PlannedSteps {
  const signedIn = useViewer()
  const { run, viewer } = useInvoiceApproval(approvalOf(invoiceId))
  const known = plan && plan.runId === run?.id ? plan.steps : null
  const canAsk = viewer.canStart && run?.state !== "approved"
  // One the viewer just made goes the same way as the one they were about to.
  const isTheirs = run?.state === "running" && signedIn !== null && run.starter?.userId === signedIn.id
  const { preview } = useFlowPreview(canAsk || (isTheirs && !known) ? approvalOf(invoiceId) : null)
  return known ?? preview?.steps.filter((step) => !step.passedOver) ?? []
}

/** Who an open step still waits on. */
const waitingOn = ({ key, waitingOn: asked }: Step, approvers: Approvers, starterId: string | null | undefined) =>
  asked ? peopleAsked({ key, ...asked }, approvers, starterId) : []

/** Who still has to approve a draft, in order. Nobody while it's rejected, until someone asks again. */
export function useApprovers(invoice: SummarizedInvoice, plan: ApprovalPlan | null): Approver[] {
  const { run } = useInvoiceApproval(approvalOf(invoice.id))
  const signedIn = useViewer()
  const steps = useSteps(invoice.id, plan)
  const standing = run ? standingOf(run) : "needed"
  if (invoice.status !== "draft" || standing === "approved" || standing === "rejected") {
    return []
  }
  const step = run?.state === "running" ? run.step : null
  if (step && standing === "changes") {
    const people = run?.starter ? [run.starter] : []
    return [{ key: step.key, people, detail: "To make changes", isNow: true, tone: "standing-changes" }]
  }
  // Whoever would ask is whoever's reading, until someone has.
  const starterId = step ? run?.starter?.userId : signedIn?.id
  const ahead = steps.slice(step ? steps.findIndex(({ key }) => key === step.key) + 1 : 0)
  return [
    ...(step
      ? [
          {
            key: step.key,
            people: waitingOn(step, invoice.approvers, starterId),
            detail: step.name,
            isNow: true,
            tone: "standing-review"
          } as const
        ]
      : []),
    ...ahead.map(
      (planned) =>
        ({
          key: planned.key,
          people: peopleAsked(planned, invoice.approvers, starterId),
          detail: planned.name,
          isNow: false,
          tone: "standing-needed"
        }) as const
    )
  ]
}

/** Where the approval stands, for a sentence about it. */
interface Situation {
  run: Run | null
  viewerId: string | undefined
  canRespond: boolean
  approvers: Approvers
}

/** Where the approval stands in a sentence, from the viewer's side. */
function headlineOf({ run, viewerId, canRespond, approvers }: Situation) {
  switch (run?.state) {
    case "running": {
      if (isStarterStep(run.step)) {
        return run.starter?.userId === viewerId
          ? `${nameOf(lastAnswer(run, "changes")?.person ?? null)} asked you for changes`
          : `Waiting for ${nameOf(run.starter)} to make changes`
      }
      if (canRespond) {
        return run.starter?.userId === viewerId ? onlyYou : `${nameOf(run.starter)} needs your approval`
      }
      const people = run.step ? waitingOn(run.step, approvers, run.starter?.userId) : []
      return people.length > 0 ? `Waiting for ${anyOf(people)}` : "There’s nobody to approve this"
    }
    case "approved":
      return "Approved, ready to send"
    case "rejected": {
      const person = lastAnswer(run, "reject")?.person ?? null
      return `Rejected by ${person?.userId === viewerId ? "you" : nameOf(person)}`
    }
    default:
      return "Needs approval"
  }
}

const onlyYou = "You’re the only one who can approve this"

/** The answer that keeps an invoice from being sent now: a rejection, or changes someone asked for. */
function blockingAnswer(run: Run | null) {
  if (!run) {
    return null
  }
  const decisions = { changes: "changes", rejected: "reject" } as const
  const standing = standingOf(run)
  return standing === "changes" || standing === "rejected" ? lastAnswer(run, decisions[standing]) : null
}

type ReasonedAnswer = "requestChanges" | "reject"

interface ReasonDialogProps {
  answer: ReasonedAnswer
  open: boolean
  onOpenChange(open: boolean): void
  invoice: Invoice
  /** Who asked for approval. */
  starter: Named | null
  /** Gives the answer, and says whether it went through. */
  onAnswer(reason: string): Promise<boolean>
  /** Why the last answer didn't go through. */
  error: string | null
  /** Gets focus after an answer, which takes the button that opened this with it. */
  headingRef: RefObject<HTMLHeadingElement | null>
}

/** Asks why, before asking for changes to an invoice or rejecting it. */
function ReasonDialog(props: ReasonDialogProps) {
  const { answer, open, onOpenChange, invoice, starter, onAnswer, error, headingRef } = props
  const id = useId()
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  /** What gets focus once this closes: what opened it, or the heading after an answer. */
  const nextFocusRef = useRef<HTMLElement | null>(null)
  const [reason, setReason] = useState("")
  const [isMissing, setMissing] = useState(false)
  const [status, setStatus] = useState<"idle" | "sending" | "failed">("idle")
  const words =
    answer === "reject"
      ? {
          title: `Reject ${invoice.number}`,
          question: "Why are you rejecting it?",
          missing: "Say why you’re rejecting it.",
          submit: "Reject"
        }
      : {
          title: `Ask ${nameOf(starter)} for changes`,
          question: "What needs to change?",
          missing: "Say what needs to change.",
          submit: "Ask for changes"
        }
  const problem = isMissing ? words.missing : status === "failed" && error

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (status === "sending") {
      return
    }
    if (!reason.trim()) {
      setMissing(true)
      reasonRef.current?.focus()
      return
    }
    setStatus("sending")
    if (await onAnswer(reason)) {
      // The button that opened this may still be there, but not for long.
      nextFocusRef.current = headingRef.current
      onOpenChange(false)
    } else {
      setStatus("failed")
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen: boolean) => {
        if (!isOpen) {
          setReason("")
          setMissing(false)
          setStatus("idle")
        }
      }}
    >
      <DialogContent
        className="reason-dialog"
        initialFocus={() => {
          nextFocusRef.current = document.activeElement as HTMLElement | null
          return reasonRef.current
        }}
        finalFocus={() => (nextFocusRef.current?.isConnected ? nextFocusRef.current : headingRef.current)}
      >
        <form className="stack" onSubmit={(event) => void submit(event)} noValidate>
          <DialogHeader>
            <DialogTitle>{words.title}</DialogTitle>
            <DialogDescription>Your team can read this on the timeline. Customers can’t.</DialogDescription>
          </DialogHeader>
          <Field data-invalid={isMissing || undefined}>
            <FieldLabel htmlFor={id}>{words.question}</FieldLabel>
            <Textarea
              id={id}
              ref={reasonRef}
              rows={3}
              maxLength={2000}
              required
              value={reason}
              aria-invalid={isMissing || undefined}
              aria-describedby={problem ? `${id}-problem` : undefined}
              onChange={(event) => {
                setReason(event.target.value)
                setMissing(false)
              }}
            />
            {problem && <FieldError id={`${id}-problem`}>{problem}</FieldError>}
          </Field>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <Button
              type="submit"
              variant={answer === "reject" ? "destructive" : "default"}
              aria-disabled={status === "sending"}
            >
              {words.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface ApprovalPanelProps {
  invoice: SummarizedInvoice
  isSending: boolean
  /** Marks the invoice as sent. */
  onSend(): Promise<void>
}

/** What a draft needs before it's sent: where its approval stands in one sentence, and what the viewer can do about it. */
export function ApprovalPanel({ invoice, isSending, onSend }: ApprovalPanelProps) {
  const router = useRouter()
  const workflows = createWorkflowsClient<App>(useBetterApps())
  const signedIn = useViewer()
  const approval = useInvoiceApproval(approvalOf(invoice.id))
  const { run, viewer, state, error, writeError } = approval
  const comments = useThreads<CommentTypes>({ subjectType: "invoice", subjectId: invoice.id })
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<{ answer: ReasonedAnswer; open: boolean }>({ answer: "reject", open: false })
  const isOpen = run?.state === "running"
  const isMine = signedIn !== null && run?.starter?.userId === signedIn.id
  const canAsk = viewer.canStart && run?.state !== "approved"
  const [firstStep] = useSteps(invoice.id, invoice.plan)
  // Nobody asks themselves for an approval, so an owner without anyone else to ask just approves it.
  const approvesAlone = canAsk && firstStep?.key === ownStep

  if (!run && state !== "ready") {
    return (
      <section className="next" aria-label="Approval">
        {state === "error" ? (
          <div className="stack" role="alert">
            <p className="form-error">The approval couldn’t load. {error?.message}</p>
            <div>
              <Button variant="outline" size="sm" onClick={() => void approval.refresh()}>
                Try again
              </Button>
            </div>
          </div>
        ) : (
          <p className="muted">
            <Spinner /> Loading the approval
          </p>
        )}
      </section>
    )
  }

  const situation = { run, viewerId: signedIn?.id, canRespond: viewer.canRespond, approvers: invoice.approvers }

  /** Makes a change, then says so. Whether it went through. The panel's buttons are disabled meanwhile. */
  async function send<Written>(write: () => Promise<Written | null>, wordsFor: (written: Written) => string) {
    setBusy(true)
    const written = await write()
    setBusy(false)
    // The timeline may have more to it now, even when someone else got there first.
    void router.invalidate()
    if (written) {
      toast.add({ title: wordsFor(written), timeout: 4000 })
    }
    return written !== null
  }

  /** The same, from a button on the panel. Focus moves to the heading, since the button may be gone. */
  async function sendFromPanel<Written>(...change: Parameters<typeof send<Written>>) {
    if (await send(...change)) {
      headingRef.current?.focus()
    }
  }

  const start = async () =>
    sendFromPanel(
      async () => approval.start(),
      () => "Asked for approval"
    )

  const approve = async () =>
    sendFromPanel(
      async () => approval.approve(),
      (written) => {
        if (run && isStarterStep(run.step)) {
          return "Asked for approval again"
        }
        return written.state === "approved"
          ? `${invoice.number} approved`
          : `Approved. ${headlineOf({ ...situation, run: written, canRespond: false })}.`
      }
    )

  /** Asks for an approval that only the viewer can give, and gives it. */
  const approveAlone = async () =>
    sendFromPanel(
      async (): Promise<Pick<Run, "state"> | null> => {
        const started = await approval.start()
        if (!started?.step) {
          return started
        }
        // If this fails, the request is open and the panel has the button to approve it.
        const approved = await workflows.write("approve", { stepId: started.step.id }).catch(() => null)
        return approved?.run ?? started
      },
      (written) => (written.state === "approved" ? `${invoice.number} approved` : "Asked for approval")
    )

  async function answerWithReason(answer: ReasonedAnswer, reason: string) {
    const isSent = await send(
      async () => approval[answer]({ note: reason }),
      () => (answer === "reject" ? `${invoice.number} rejected` : "Asked for changes")
    )
    if (isSent) {
      // The server has posted the reason as a comment by now.
      void comments.refresh().catch(() => undefined)
    }
    return isSent
  }

  async function withdraw() {
    const confirmed = await modals.confirm({
      title: `Withdraw the request to approve ${invoice.number}?`,
      description: "Any approvals so far won’t count. You can ask again later.",
      confirmLabel: "Withdraw request"
    })
    if (confirmed) {
      await sendFromPanel(
        async () => approval.cancel(),
        () => "Request withdrawn"
      )
    }
  }

  const standing = run ? standingOf(run) : "needed"
  const canDecide = isOpen && viewer.canRespond && standing === "review"
  const canAskAgain = isOpen && viewer.canRespond && standing === "changes"
  // The owner can withdraw it too, such as when nobody answers. Whoever it's waiting on answers it instead.
  const canWithdraw = isOpen && !viewer.canRespond && (isMine || viewer.canManage)
  const answer = blockingAnswer(run)

  return (
    <section className="next" aria-label="Approval">
      <h2 ref={headingRef} tabIndex={-1} className="next-title">
        {approvesAlone && standing === "needed" ? onlyYou : headlineOf(situation)}
      </h2>
      {answer && <CommentQuote threadId={reasonIdOf(answer.id)} />}
      {(canDecide || canAskAgain || canAsk || standing === "approved") && (
        <div className="next-actions">
          {canDecide && (
            <>
              <Button className="next-main" disabled={busy} focusableWhenDisabled onClick={() => void approve()}>
                Approve
              </Button>
              {!isMine && (
                <>
                  <Button
                    variant="outline"
                    disabled={busy}
                    focusableWhenDisabled
                    onClick={() => setAsking({ answer: "requestChanges", open: true })}
                  >
                    Ask for changes
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    focusableWhenDisabled
                    onClick={() => setAsking({ answer: "reject", open: true })}
                  >
                    Reject
                  </Button>
                </>
              )}
            </>
          )}
          {canAskAgain && (
            <Button className="next-main" disabled={busy} focusableWhenDisabled onClick={() => void approve()}>
              Ask for approval again
            </Button>
          )}
          {approvesAlone && (
            <Button className="next-main" disabled={busy} focusableWhenDisabled onClick={() => void approveAlone()}>
              Approve
            </Button>
          )}
          {canAsk && !approvesAlone && (
            // Nothing presses anyone to ask again after a rejection.
            <Button
              className="next-main"
              variant={standing === "rejected" ? "outline" : "default"}
              disabled={busy}
              focusableWhenDisabled
              onClick={() => void start()}
            >
              {standing === "rejected" && isMine ? "Ask for approval again" : "Ask for approval"}
            </Button>
          )}
          {standing === "approved" && (
            <Button className="next-main" disabled={isSending} focusableWhenDisabled onClick={() => void onSend()}>
              Mark as sent
            </Button>
          )}
        </div>
      )}
      {writeError && !asking.open && (
        <p className="form-error" role="alert">
          {writeError.message}
        </p>
      )}
      {canWithdraw && (
        <Button
          variant="link"
          size="sm"
          className="next-quiet"
          disabled={busy}
          focusableWhenDisabled
          onClick={() => void withdraw()}
        >
          Withdraw request
        </Button>
      )}
      <ReasonDialog
        answer={asking.answer}
        open={asking.open}
        onOpenChange={(open) => setAsking((last) => ({ ...last, open }))}
        invoice={invoice}
        starter={run?.starter ?? null}
        onAnswer={async (reason) => answerWithReason(asking.answer, reason)}
        error={writeError?.message ?? null}
        headingRef={headingRef}
      />
    </section>
  )
}

/** What someone asked the viewer for. */
export interface WaitingRequest {
  title: string
  askedBy: string
}

/** What waits on the viewer, by the invoice's id. */
export function useWaitingForYou(): ReadonlyMap<string, WaitingRequest> {
  const { items } = useWorkflowInbox()
  return new Map(
    items.map(({ run }) => [
      run.subjectId,
      standingOf(run) === "changes"
        ? { title: "Needs your changes", askedBy: nameOf(lastAnswer(run, "changes")?.person ?? null) }
        : { title: "Needs your approval", askedBy: nameOf(run.starter) }
    ])
  )
}
