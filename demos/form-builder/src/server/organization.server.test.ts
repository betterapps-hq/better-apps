import { domain, form, member, organization } from "@schema"
import { expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { requestHeaders } from "../../test/browser"
import { sampleForm, signInAs } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import { app } from "./app.server"
import { auth } from "./auth.server"
import { addFile, readFile } from "./files.server"
import { deleteOrganization, listOrganizations, startOrganization } from "./organization.server"
import { records } from "./records.server"
import { findSite, siteOrigin } from "./site.server"

startWithSamples()

const headers = () => new Headers(requestHeaders())

it("knows nobody’s organizations", async () => {
  expect(await listOrganizations("nobody")).toEqual([])
})

it("doesn’t give out an address that’s taken", async () => {
  await signInAs("Theo")
  await expect(startOrganization("Harbor", "harbor-repair", headers())).rejects.toThrow(
    "Someone has that address already. Try another."
  )
})

it("makes no organization when it can’t get its address", async () => {
  await signInAs("Theo")
  const add = vi.spyOn(app.api.domains, "add").mockRejectedValue(new Error("Not now."))
  await expect(startOrganization("Garden Club", "garden-club", headers())).rejects.toThrow("Not now.")
  add.mockRestore()
  expect(await db.select().from(organization).where(eq(organization.slug, "garden-club"))).toEqual([])
})

it("only lets an owner delete an organization", async () => {
  await signInAs("Nadia")
  const { orgId } = await sampleForm("whats-broken")
  await expect(deleteOrganization({ userId: "nadia", orgId, roles: ["admin"] }, headers())).rejects.toThrow(
    "Only an owner can delete an organization."
  )
  expect(await db.select().from(form).where(eq(form.orgId, orgId))).not.toEqual([])
})

it("finds whose forms are on a host", async () => {
  const { orgId } = await sampleForm("whats-broken")
  const { hostname } = new URL(await siteOrigin(orgId))
  expect(await findSite(hostname)).toEqual({ id: orgId, name: "Harbor Repair Café" })
  expect(await findSite("harbor-repair")).toEqual({ id: orgId, name: "Harbor Repair Café" })
  expect(await findSite("forms.localhost")).toBeNull()
  expect(await findSite("nobody.example.com")).toBeNull()
  expect(await findSite("nobody")).toBeNull()
})

it("shows forms on the app’s own site for an organization without an address", async () => {
  const { orgId } = await sampleForm("whats-broken")
  await db.delete(domain).where(eq(domain.orgId, orgId))
  expect(await siteOrigin(orgId)).toMatch(/\/f\/harbor-repair$/)
  expect(await siteOrigin("gone")).toMatch(/\/f\/gone$/)
})

it("knows where records are, and whose they are", async () => {
  const { id, orgId } = await sampleForm("whats-broken")
  const { id: draft } = await sampleForm("borrow-a-tool")
  expect(await records.urlOf({ subjectType: "form", subjectId: id })).toMatch(/\/whats-broken$/)
  expect(await records.urlOf({ subjectType: "form", subjectId: draft })).toBe("/")
  expect(await records.urlOf({ subjectType: "response", subjectId: "gone" })).toBe("/")
  expect(await records.orgOf({ subjectType: "form", subjectId: id })).toBe(orgId)
  expect(await records.orgOf({ subjectType: "form", subjectId: "gone" })).toBeNull()
  expect(await records.orgOf({ subjectType: "brand", subjectId: orgId })).toBe(orgId)
  expect(await records.isPublic({ subjectType: "form", subjectId: draft })).toBe(false)
})

it("says when a file can’t be stored or read", async () => {
  const { id, orgId } = await sampleForm("whats-broken")
  const [someone] = await db.select().from(member).where(eq(member.organizationId, orgId)).limit(1)
  const handle = vi.spyOn(app, "handler").mockImplementation(async () => new Response(null, { status: 507 }))
  await expect(
    addFile({ userId: someone!.userId, orgId, roles: ["owner"] }, "form", id, {
      name: "garden.png",
      contentType: "image/png",
      body: new Uint8Array(4)
    })
  ).rejects.toThrow("garden.png couldn’t be uploaded: 507")
  await expect(readFile({ name: "garden.png", url: "/api/apps/attachments/files/1/content" })).rejects.toThrow(
    "garden.png couldn’t be read: 507"
  )
  handle.mockRestore()
})

it("takes sign-ins from an organization’s own domain, and from no other", async () => {
  const { orgId } = await sampleForm("whats-broken")
  // Better Auth only looks at this outside of tests, so it's asked here.
  const trusted = async (address?: string) => auth.options.trustedOrigins(address ? new Request(address) : undefined)
  const own = await siteOrigin(orgId)
  expect(await trusted(`${own}/api/auth/sign-in/anonymous`)).toEqual([own])
  expect(await trusted("https://nobody.example.com/api/auth/sign-in/anonymous")).toEqual([])
  expect(await trusted("http://forms.localhost/api/auth/sign-in/anonymous")).toEqual([])
  expect(await trusted()).toEqual([])
})
