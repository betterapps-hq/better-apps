// An appointment that someone has to approve, with the approvals feature and the wiring the spec shows.
import { workflows, type WorkflowsEventData } from "@better-apps/approval-workflows"
import { testDatabase, testIdentity } from "@better-apps/testing"
import { createBetterApps, defineFeature, type EventHandler } from "better-apps"
import { describe, expect, it } from "vite-plus/test"
import { at, guest, openForBooking, refusal, stopTheClock, users, visitor } from "../test/app.js"
import { isSqlite } from "../test/databases.js"
import { scheduling, type SchedulingEventData } from "./index.js"

stopTheClock()

const ten = at("2027-01-05T10:00")
const eleven = at("2027-01-05T11:00")

function clinic() {
  const errors: unknown[] = []
  const identity = testIdentity([...users])

  /** Asks about a request, starts over when it moved, and stops once there's nothing to answer. */
  const follow = async (bookingId: string) => {
    const { booking } = await app.api.scheduling.getBooking({ bookingId })
    const record = { subjectType: "scheduling.booking", subjectId: bookingId, flow: "appointment" } as const
    if (booking.requestId === null) {
      const { run } = await app.api.workflows.getLatest(record)
      if (run?.state === "running") {
        await app.api.workflows.cancel({ runId: run.id })
      }
      return
    }
    const asking = { ...record, version: booking.requestId }
    const { runs } = await app.api.workflows.changed(asking)
    if (runs.length === 0) {
      await app.api.workflows.start(asking)
    }
  }
  const answerFor = async (
    { subjectType, subjectId, version }: WorkflowsEventData["run.approved"]["run"],
    status: "confirmed" | "declined"
  ) => {
    if (subjectType !== "scheduling.booking" || !version) {
      return
    }
    const { booking } = await app.api.scheduling.getBooking({ bookingId: subjectId })
    if (booking.requestId === version) {
      await app.api.scheduling.answerRequest({ bookingId: subjectId, requestId: version, status })
    }
  }
  const onBooking: EventHandler = async ({ data }) =>
    follow((data as SchedulingEventData["booking.requested"]).booking.id)
  const appointmentApproval = defineFeature({
    id: "appointmentApproval",
    on: {
      scheduling: {
        "booking.requested": onBooking,
        "booking.confirmed": onBooking,
        "booking.declined": onBooking,
        "booking.cancelled": onBooking,
        "booking.rescheduleRequested": onBooking
      },
      workflows: {
        "run.approved": ({ data }) => answerFor((data as WorkflowsEventData["run.approved"]).run, "confirmed"),
        "run.rejected": ({ data }) => answerFor((data as WorkflowsEventData["run.rejected"]).run, "declined")
      }
    }
  })
  const app = createBetterApps({
    database: testDatabase(),
    identity,
    onError: (error) => void errors.push(error),
    features: [
      scheduling({ canManage: ({ actor }) => actor.roles.includes("teacher") }),
      workflows({
        flows: {
          appointment: { name: "Appointment", steps: [{ key: "desk", requires: [{ people: [{ userId: "priya" }] }] }] }
        },
        subjects: { "scheduling.booking": { flows: ["appointment"] } }
      }),
      appointmentApproval
    ]
  })
  const openRun = async (subjectId: string) => {
    const { run } = await app.api.workflows.getLatest({
      subjectType: "scheduling.booking",
      subjectId,
      flow: "appointment"
    })
    return run?.state === "running" ? run : null
  }
  return { app, api: app.api.scheduling, as: (id: string) => ({ actor: identity.actor(id) }), errors, openRun }
}

/** A clinic where Vic has asked for Tuesday at ten, and Priya at the desk is asked whether that's all right. */
async function asked() {
  const test = clinic()
  const { id: eventTypeId } = await openForBooking(test, { requiresConfirmation: true })
  const { booking, events, key } = await test.api.book({ eventTypeId, startTime: ten, ...visitor }, guest)
  await test.app.deliverEvents()
  const bookingId = booking.id
  const ref = { bookingId, key: key ?? "" }
  /** What Priya says to the step that's open. */
  const say = async (word: "approve" | "reject") => {
    const run = await test.openRun(bookingId)
    await test.app.api.workflows.respond({ stepId: run!.step!.id, decision: word }, test.as("priya"))
    await test.app.deliverEvents()
  }
  const current = async () => (await test.api.getBooking(ref, guest)).booking
  return { ...test, booking, ref, eventId: events[0]!.id, say, current }
}

// The other databases that tests run on only have the tables of scheduling.
describe.skipIf(!isSqlite)("an appointment that needs an approval", () => {
  it("is confirmed once it's approved, and declined once it's rejected", async () => {
    const yes = await asked()
    expect((await yes.current()).status).toBe("pending")
    await yes.say("approve")
    expect(await yes.current()).toMatchObject({ status: "confirmed", requestId: null })
    const no = await asked()
    await no.say("reject")
    expect((await no.current()).status).toBe("declined")
    expect([...yes.errors, ...no.errors]).toEqual([])
  })

  it("starts over when it's moved, so nobody approves the old time", async () => {
    const { api, app, as, ref, eventId, booking, say, current, openRun, errors } = await asked()
    const before = await openRun(ref.bookingId)
    await api.rescheduleBooking({ ...ref, eventId, startTime: eleven }, guest)
    await app.deliverEvents()
    const { requestId } = await current()
    expect(requestId).not.toBe(booking.requestId)
    expect(await openRun(ref.bookingId)).toMatchObject({ id: before!.id, version: requestId })
    expect(
      await refusal(app.api.workflows.respond({ stepId: before!.step!.id, decision: "approve" }, as("priya")))
    ).toBe("CLOSED")
    await say("approve")
    expect((await current()).status).toBe("confirmed")
    expect(errors).toEqual([])
  })

  it("goes on with the same step when a message comes twice, or a host asks for another time", async () => {
    const { api, app, as, ref, eventId, openRun, say, current, errors } = await asked()
    const before = await openRun(ref.bookingId)
    const { bookingId } = ref
    await api.requestReschedule({ bookingId, eventId, answer: "maybe", comment: "Could we do eleven?" }, as("maya"))
    await app.deliverEvents()
    expect((await openRun(bookingId))?.step?.id).toBe(before!.step!.id)
    await say("approve")
    expect((await current()).status).toBe("confirmed")
    expect(errors).toEqual([])
  })

  it("asks nobody any more once it's cancelled, or once its host has answered", async () => {
    const gone = await asked()
    await gone.api.cancelBooking(gone.ref, guest)
    await gone.app.deliverEvents()
    expect(await gone.openRun(gone.ref.bookingId)).toBe(null)
    const { api, app, as, booking, openRun, errors } = await asked()
    const answer = { bookingId: booking.id, requestId: booking.requestId!, status: "confirmed" } as const
    await api.answerRequest(answer, as("maya"))
    await app.deliverEvents()
    expect(await openRun(booking.id)).toBe(null)
    expect([...gone.errors, ...errors]).toEqual([])
  })
})
