import { invitation, member, organization, user as account } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { expect, it } from "vite-plus/test"
import { and, db, eq } from "void/db"
import { click, openPage, pickFrom, press, refusing, isShown, type } from "../../test/page"
import { startWithSamples } from "../../test/startWithSamples"

startWithSamples()

/** Someone’s role in the café. Theo sings in the choir too. */
async function roleOf(email: string) {
  const [found] = await db
    .select({ role: member.role })
    .from(member)
    .innerJoin(account, eq(account.id, member.userId))
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(and(eq(account.email, email), eq(organization.slug, "harbor-repair")))
  return found?.role
}

it("gives someone another role", async () => {
  await openPage("/people", "Alex")
  await pickFrom("Role of Theo Lang: Member", /^Member/)
  expect(await roleOf("theo@example.com")).toBe("member")
  await pickFrom("Role of Theo Lang: Member", /^Admin/)
  expect(await isShown("Theo is an admin now")).toBe(true)
  await screen.findByRole("button", { name: "Role of Theo Lang: Admin" })
  expect(await roleOf("theo@example.com")).toBe("admin")
})

it("removes someone, after asking", async () => {
  await openPage("/people", "Nadia")
  await press("Remove Theo Lang")
  await press("Keep Theo")
  expect(await roleOf("theo@example.com")).toBe("member")
  await press("Remove Theo Lang")
  await press("Remove Theo")
  expect(await isShown("Theo Lang is removed")).toBe(true)
  expect(await roleOf("theo@example.com")).toBeUndefined()
  await waitFor(() => expect(screen.queryByText("theo@example.com")).toBeNull())
})

it("makes an invitation with a link to send", async () => {
  await openPage("/people", "Alex")
  await press("Make the invitation")
  expect(await isShown("Enter their email.")).toBe(true)
  await type("Their email", "nadia@example.com")
  await press("Make the invitation")
  expect(await isShown("They’re on the team already.")).toBe(true)
  await type("Their email", "sam@example.com")
  await click(screen.getByRole("radio", { name: "Admin" }))
  await press("Make the invitation")
  await screen.findByRole("heading", { name: "The invitation is ready" })
  await press("Copy the link")
  expect(await isShown("Invitation link copied")).toBe(true)
  const [made] = await db.select().from(invitation).where(eq(invitation.email, "sam@example.com"))
  expect(made?.role).toBe("admin")
  expect(await navigator.clipboard.readText()).toBe(`http://forms.localhost/join/${made!.id}`)
  await press("Invite someone else")
  await screen.findByRole("button", { name: "Make the invitation" })
})

it("cancels an invitation, and copies its link", async () => {
  await openPage("/people", "Alex")
  await press("Copy link for jules@example.com")
  expect(await isShown("Invitation link copied")).toBe(true)
  await press("Cancel the invitation for jules@example.com")
  expect(await isShown("The invitation for jules@example.com is canceled")).toBe(true)
  await waitFor(() => expect(screen.queryByText("jules@example.com")).toBeNull())
})

it("only shows members who’s there", async () => {
  await openPage("/people", "Theo")
  expect(await isShown("nadia@example.com")).toBe(true)
  expect(screen.queryByRole("button", { name: "Invite" })).toBeNull()
  expect(screen.queryByRole("button", { name: /Remove|Role of/ })).toBeNull()
})

it("says why a change is refused", async () => {
  await openPage("/people", "Alex", { answerFirst: refusing("/api/auth/", "Not now.") })
  await pickFrom("Role of Theo Lang: Member", /^Admin/)
  expect(await isShown("Not now.")).toBe(true)
})

it("changes people and invites them on a phone", async () => {
  await openPage("/people", "Alex", { isPhone: true })
  await press(/^Theo Lang/)
  const sheet = await screen.findByRole("dialog", { name: "Theo Lang" })
  await click(within(sheet).getByRole("radio", { name: "Admin" }))
  expect(await isShown("Theo is an admin now")).toBe(true)
  await press("Close")
  await press(/^Rosa Silva/)
  await click(
    within(await screen.findByRole("dialog", { name: "Rosa Silva" })).getByRole("button", {
      name: "Remove from the team"
    })
  )
  await press("Remove Rosa")
  expect(await isShown("Rosa Silva is removed")).toBe(true)
  await press(/^jules@example\.com/)
  const invited = await screen.findByRole("dialog", { name: "jules@example.com" })
  await click(within(invited).getByRole("button", { name: "Send the link" }))
  expect(await isShown("Link copied")).toBe(true)
  await click(within(invited).getByRole("button", { name: "Copy the link" }))
  expect(await isShown("Invitation link copied")).toBe(true)
  await click(within(invited).getByRole("button", { name: "Cancel the invitation" }))
  expect(await isShown("The invitation for jules@example.com is canceled")).toBe(true)
  await press("Invite")
  const invite = await screen.findByRole("dialog", { name: "Invite someone" })
  expect(within(invite).getByLabelText("Their email")).toBeTruthy()
})
