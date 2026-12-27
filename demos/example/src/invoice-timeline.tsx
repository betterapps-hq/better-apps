import { useThreads } from "@better-apps/comments/react"
import {
  Avatar,
  AvatarFallback,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Spinner
} from "@buildkitgg/shadcn"
import { AlertRegion } from "@buildkitgg/shadcn-alerts-manager"
import { Link, useLocation } from "@tanstack/react-router"
import { BanknoteIcon, CheckIcon, ClockIcon, SendHorizontalIcon, Undo2Icon, XIcon } from "lucide-react"
import { useRef, useState, type ComponentType, type ReactNode } from "react"
import type { Activity, ActivityType } from "./activity"
import { initials } from "./app-shell"
import type { CommentTypes } from "./app-types"
import { reasonIdOf } from "./approval-reason"
import type { ApprovalPlan } from "./approvals.functions"
import { formatDay } from "./format"
import { anyOf, useActivity, useApprovers, type Approver } from "./invoice-approval"
import { Composer, ThreadStop, useInvoiceComments, type Thread } from "./invoice-comments"
import type { SummarizedInvoice } from "./invoice-summary"
import { Stop } from "./stop"
import { alerts } from "./ui"
import { useViewer } from "./viewer"

const headingId = "timeline-title"

/** What happened, after the name of whoever did it. */
const words: Record<ActivityType, string> = {
  created: "created the invoice",
  asked: "asked for approval",
  approved: "approved it",
  changesRequested: "asked for changes",
  rejected: "rejected it",
  withdrawn: "withdrew the request",
  sent: "marked it as sent",
  markedOverdue: "marked it as overdue",
  paid: "recorded the payment",
  paymentRemoved: "removed the payment",
  movedToDrafts: "moved it back to drafts"
}

/** The moments that decide what happens to an invoice, which stand out from the rest. */
const milestones: Partial<Record<ActivityType, { tone: string; Icon: ComponentType }>> = {
  approved: { tone: "standing-approved", Icon: CheckIcon },
  changesRequested: { tone: "standing-changes", Icon: Undo2Icon },
  rejected: { tone: "standing-rejected", Icon: XIcon },
  sent: { tone: "marker-plain", Icon: SendHorizontalIcon },
  paid: { tone: "status-paid", Icon: BanknoteIcon }
}

function Marker({ type }: { type: ActivityType }) {
  const milestone = milestones[type]
  return milestone ? (
    <span className={`marker-icon ${milestone.tone}`}>
      <milestone.Icon />
    </span>
  ) : (
    <span className="marker-dot" />
  )
}

/** Something on the line that has a time. */
type Moment = { key: string; at: Date } & (
  | { activity: Activity; isRepeat: boolean; thread: Thread | null }
  | { thread: Thread }
  | { isDueDate: true }
)

interface MomentsOf {
  activity: readonly Activity[]
  threads: readonly Thread[]
  /** When payment was due, once that has passed. */
  dueOn: string | null
}

/** Everything that happened, from first to last. A reason goes with the answer it's for rather than on its own. */
function momentsOf({ activity, threads, dueOn }: MomentsOf): Moment[] {
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const reasons = new Set<string>()
  let hasAsked = false
  const happened = activity.map((item): Moment => {
    const isReasoned = item.type === "changesRequested" || item.type === "rejected"
    const thread = (isReasoned && byId.get(reasonIdOf(item.id))) || null
    if (thread) {
      reasons.add(thread.id)
    }
    const isRepeat = item.type === "asked" && hasAsked
    hasAsked ||= item.type === "asked"
    return { key: item.id, at: item.at, activity: item, isRepeat, thread }
  })
  return [
    ...happened,
    ...threads
      .filter(({ id }) => !reasons.has(id))
      .map((thread): Moment => ({ key: thread.id, at: thread.createdAt, thread })),
    // Late from the end of the day it was due.
    ...(dueOn ? [{ key: "due", at: new Date(`${dueOn}T23:59:59Z`), isDueDate: true } as const] : [])
  ].sort((a, b) => a.at.getTime() - b.at.getTime())
}

/** Says who something waits on, or who comes after them. */
function ApproverStop({ approver }: { approver: Approver }) {
  const { people, detail, isNow, tone } = approver
  const viewer = useViewer()
  const [first] = people
  const isViewer = people.length === 1 && first?.userId === viewer?.id
  const names = isViewer ? "You" : anyOf(people) || "Nobody to ask"
  return (
    <Stop
      when={isNow ? "now" : "ahead"}
      marker={
        <span className={`marker-person ${tone}`}>
          <Avatar size="sm">
            <AvatarFallback>{initials(first?.name)}</AvatarFallback>
          </Avatar>
        </span>
      }
      title={isNow && people.length > 0 ? `Waiting for ${isViewer ? "you" : names}` : names}
      detail={detail}
    />
  )
}

interface TimelineProps {
  invoice: SummarizedInvoice
  /** What has happened to the invoice, from first to last. */
  activity: readonly Activity[]
  /** The steps of the open request the page loaded with, if there was one. */
  plan: ApprovalPlan | null
}

/**
 * The invoice's story on one line: what happened to it, what people said about it, and who or what it waits for next.
 * Someone who isn't in its organization sees what a share link lets them see, and can comment when it was shared for that.
 */
export function Timeline({ invoice, activity, plan }: TimelineProps) {
  const viewer = useViewer()
  const { subject, commenter } = useInvoiceComments()
  const { threads, state, error, hasMore, loadMore, refresh } = useThreads<CommentTypes>(subject)
  const approvers = useApprovers(invoice, plan)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const isOwed = invoice.status === "sent" || invoice.status === "overdue"
  const moments = momentsOf({
    activity: useActivity(invoice.id, activity),
    threads,
    dueOn: isOwed && invoice.daysLate > 0 ? invoice.dueOn : null
  })
  // What was there from the start is just there. What comes later moves into place.
  const [initial] = useState(() => new Set(moments.map(({ key }) => key)))
  const isLoading = state === "loading" && threads.length === 0
  const goToHeading = () => headingRef.current?.focus()

  function stopOf(moment: Moment, before: Moment | undefined): ReactNode {
    const shared = {
      at: moment.at,
      isSameDay: before !== undefined && formatDay(before.at) === formatDay(moment.at),
      isNew: !initial.has(moment.key)
    }
    if ("isDueDate" in moment) {
      return (
        <Stop
          key={moment.key}
          {...shared}
          marker={
            <span className="marker-icon status-overdue">
              <ClockIcon />
            </span>
          }
          title={<strong>Payment was due</strong>}
        />
      )
    }
    if (!("activity" in moment)) {
      return <ThreadStop key={moment.key} {...shared} thread={moment.thread} onGone={goToHeading} />
    }
    const { type, person } = moment.activity
    const did = moment.isRepeat ? `${words[type]} again` : words[type]
    const title = person ? (
      <>
        <strong>{viewer && person.userId === viewer.id ? "You" : (person.name ?? "Someone")}</strong> {did}
      </>
    ) : (
      <strong>{type === "paid" ? "Paid" : "Sent"}</strong>
    )
    const stop = { ...shared, marker: <Marker type={type} />, title }
    return moment.thread ? (
      <ThreadStop key={moment.key} {...stop} thread={moment.thread} onGone={goToHeading} />
    ) : (
      <Stop key={moment.key} {...stop} />
    )
  }

  return (
    <section className="timeline" aria-labelledby={headingId}>
      <h2 id={headingId} ref={headingRef} tabIndex={-1}>
        Timeline
      </h2>
      {hasMore && (
        <Button variant="outline" size="sm" onClick={() => void loadMore().catch(() => undefined)}>
          Show more comments
        </Button>
      )}
      <ol className="stops">
        {moments.map((moment, index) => stopOf(moment, moments[index - 1]))}
        {approvers.map((approver) => (
          <ApproverStop key={approver.key} approver={approver} />
        ))}
        {isOwed && invoice.daysLate === 0 && (
          <Stop
            when="ahead"
            marker={<span className="marker-dot" />}
            title="Payment due"
            at={new Date(`${invoice.dueOn}T00:00:00Z`)}
          />
        )}
      </ol>
      {isLoading && (
        <p className="muted">
          <Spinner /> Loading comments
        </p>
      )}
      {state === "error" && (
        <Empty role="alert">
          <EmptyHeader>
            <EmptyTitle>Comments couldn’t load</EmptyTitle>
            <EmptyDescription>{error?.message ?? "Try again in a moment."}</EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" onClick={() => void refresh().catch(() => undefined)}>
            Try again
          </Button>
        </Empty>
      )}
      <AlertRegion manager={alerts} region="comments" label="Comment alerts" />
      {/* Without a comment box until it's known who's reading, so what one person typed never waits for the next. */}
      {commenter && (commenter.canComment ? <Composer /> : <CannotComment isSignedIn={viewer !== null} />)}
    </section>
  )
}

/** For a visitor whose link lets them read the comments, but not add any. */
function CannotComment({ isSignedIn }: { isSignedIn: boolean }) {
  const { href } = useLocation()
  if (isSignedIn) {
    return <p className="muted">Your link to this invoice lets you read the comments, but not add any.</p>
  }
  return (
    <p className="muted">
      <Link to="/sign-in" search={{ redirect: href }} className="text-link">
        Sign in
      </Link>{" "}
      to comment on this invoice.
    </p>
  )
}
