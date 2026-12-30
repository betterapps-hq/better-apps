import {
  form,
  formAddress,
  formAnswer,
  formAnswerChange,
  formResponse,
  formVersion,
  sendingLimit,
  btapShortLinksLink
} from "@schema"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { addHours } from "date-fns"
import { expect, it, vi } from "vite-plus/test"
import { and, db, desc, eq } from "void/db"
import { answer } from "../../test/answer"
import { currentBrowser } from "../../test/browser"
import { addFiles, pdf, photo } from "../../test/files"
import { cafeOrigin } from "../../test/origins"
import {
  allow,
  click,
  goOffline,
  openAgain,
  openPage,
  pickOption,
  press,
  refuse,
  isShown,
  type,
  user,
  valueOf,
  wordsIn
} from "../../test/page"
import { goTo, opening, sampleForm } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import { newOption, newQuestion, type Question } from "../questions/question"
import { filesOf } from "../server/files.server"
import { closeForm } from "../server/forms.server"

startWithSamples()

/** The newest answer to a form, with what was answered to each question. */
async function newest(formId: string) {
  const [response] = await db
    .select()
    .from(formResponse)
    .where(eq(formResponse.formId, formId))
    .orderBy(desc(formResponse.number))
    .limit(1)
  const rows = await db.select().from(formAnswer).where(eq(formAnswer.responseId, response!.id))
  return { ...response!, answers: Object.groupBy(rows, ({ questionId }) => questionId) }
}

const howMany = async (formId: string) =>
  (await db.select().from(formResponse).where(eq(formResponse.formId, formId))).length

/** Puts these questions in the volunteers' form, as people see it. */
async function ask(...questions: Question[]) {
  const { id, versionId, draft } = await sampleForm("volunteer")
  await db
    .update(formVersion)
    .set({ content: { ...draft, questions } })
    .where(eq(formVersion.id, versionId!))
  return id
}

async function fillIn() {
  await type("What are you bringing?", "A toaster")
  await click(screen.getByRole("radio", { name: "Kitchen" }))
  await type("Your name", "Sam Okafor")
  await type("Your email", "sam@example.com")
}

it("takes an answer with a photo, and thanks whoever sent it", async () => {
  const { id } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  await type("What’s wrong with it?", "It burns everything.")
  await addFiles(/^Add a photo/, photo("toaster.png"))
  expect(await isShown("toaster.png")).toBe(true)
  await click(screen.getByRole("radio", { name: "4 of 5" }))
  await click(screen.getByRole("checkbox", { name: "Tell me about the next repair day" }))
  await press("Send")
  await screen.findByRole("heading", { name: "Thank you, Sam" })
  const { number, answers, via } = await newest(id)
  expect({ number, via }).toEqual({ number: 39, via: null })
  expect(answers["q_thing"]).toMatchObject([{ value: "A toaster" }])
  expect(answers["q_kind"]).toMatchObject([{ value: "o_kitchen", words: "Kitchen" }])
  expect(
    Object.values(answers)
      .flat()
      .some((row) => row?.words === "toaster.png")
  ).toBe(true)
  expect(wordsIn(screen.getByRole("article", { name: "Answer 39" }))).toContain("A toaster")
  await press("copy your link")
  expect(await isShown("Link copied")).toBe(true)
  await press("Send another one")
  await waitFor(() => expect(valueOf("What are you bringing?")).toBe(""))
})

it("shows the photo of an answer that took hours to fill in", async () => {
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  await type("What’s wrong with it?", "It burns everything.")
  await addFiles(/^Add a photo/, photo("toaster.png"))
  await click(screen.getByRole("radio", { name: "4 of 5" }))
  // It counts the photo once that's in.
  await screen.findAllByText(/7 of 7/)
  await goTo(addHours(opening, 3))
  await press("Send")
  const shown = await screen.findByRole<HTMLImageElement>("img", { name: "From A toaster" })
  expect((await answer(shown.src)).status).toBe(200)
})

it("goes to what’s missing, and says so until it’s fixed", async () => {
  await openPage("/f/harbor-repair/whats-broken")
  await press("Send")
  expect(await isShown("3 things to fix before it’s sent")).toBe(true)
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^What are you bringing\?/)))
  await type("What are you bringing?", "A lamp")
  await type("Your name", "Sam")
  await press("One thing to fix before it’s sent")
  expect(document.activeElement).toBe(screen.getByLabelText(/^Your email/))
  await user.keyboard("sam@example")
  await user.tab()
  expect(await isShown("Add the end of the address, such as .com")).toBe(true)
  await type("Your email", "sam@example.com")
  await waitFor(() => expect(screen.queryByText(/to fix before/)).toBeNull())
  await press("Send")
  expect(await isShown("Thank you, Sam")).toBe(true)
})

it("counts where an answer came from", async () => {
  const { id } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken?via=library")
  await fillIn()
  await press("Send")
  expect(await isShown("Thank you, Sam")).toBe(true)
  expect((await newest(id)).via).toBe("library")
})

it("keeps an answer in the browser until it’s sent", async () => {
  await openPage("/f/harbor-repair/whats-broken")
  await type("What are you bringing?", "A clock")
  await waitFor(() => expect(localStorage.length).toBe(1))
  await openAgain("/f/harbor-repair/whats-broken")
  await waitFor(() => expect(valueOf("What are you bringing?")).toBe("A clock"))
  await user.clear(screen.getByLabelText(/^What are you bringing\?/))
  await waitFor(() => expect(localStorage.length).toBe(0))
})

it("leaves out what a form doesn’t take anymore from an answer that was kept", async () => {
  const [small, large, huge] = [newOption("Small"), newOption("Large"), newOption("Huge")]
  const sizes = newQuestion({ kind: "severalChoices", id: "q_sizes", title: "Sizes", options: [small, large, huge] })
  await ask(
    newQuestion({ id: "q_name", title: "Your name" }),
    newQuestion({ id: "q_when", title: "When can you come?" }),
    sizes
  )
  await openPage("/f/harbor-repair/volunteer")
  await type("Your name", "Sam Okafor")
  await type("When can you come?", "Next Saturday")
  await click(screen.getByRole("checkbox", { name: "Small" }))
  await click(screen.getByRole("checkbox", { name: "Huge" }))
  await waitFor(() => expect(localStorage.getItem(localStorage.key(0)!)).toContain(huge.id))
  const id = await ask(
    newQuestion({ kind: "longText", id: "q_name", title: "Your name" }),
    newQuestion({ kind: "date", id: "q_when", title: "When can you come?" }),
    { ...sizes, options: [small, large] }
  )
  await openAgain("/f/harbor-repair/volunteer")
  await waitFor(() => expect(valueOf("Your name")).toBe("Sam Okafor"))
  await press("Send")
  await screen.findByRole("heading", { name: "Thank you, Sam Okafor" })
  const { answers } = await newest(id)
  expect(Object.keys(answers).toSorted()).toEqual(["q_name", "q_sizes"])
  expect(answers["q_sizes"]).toMatchObject([{ words: "Small" }])
})

it("sends an answer once the connection is back", async () => {
  const { id } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  goOffline()
  await press("Send")
  expect(await isShown(/^Not sent yet. There’s no connection/)).toBe(true)
  allow()
  fireEvent(window, new Event("online"))
  expect(await isShown("Thank you, Sam")).toBe(true)
  expect(await howMany(id)).toBe(39)
})

it("waits when many answers come from one network", async () => {
  await openPage("/f/harbor-repair/whats-broken")
  currentBrowser().network = "192.0.2.7"
  await fillIn()
  await press("Send")
  expect(await isShown("Thank you, Sam")).toBe(true)
  await db.update(sendingLimit).set({ count: 60 })
  await press("Send another one")
  await fillIn()
  await press("Send")
  expect(await isShown(/^Not sent yet. Many answers are coming/)).toBe(true)
  await db.delete(sendingLimit)
  await press("Try again")
  expect(await isShown("Thank you, Sam")).toBe(true)
})

it("says why the site refuses an answer", async () => {
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  refuse("/_serverFn/", "The kettle is on fire.")
  await press("Send")
  expect(await isShown("The kettle is on fire.")).toBe(true)
})

it("refuses what a program fills in", async () => {
  const { id } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  fireEvent.change(document.querySelector("[name=website]")!, { target: { value: "https://spam.example.com" } })
  await press("Send")
  expect(await isShown(/^Something filled in a hidden field/)).toBe(true)
  expect(await howMany(id)).toBe(38)
})

it("says so when the form closes in the meantime", async () => {
  const { id, orgId } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  const member = { type: "user", id: "someone", orgId, role: "owner" } as never
  await closeForm(member, id, "We’re full this month.")
  await press("Send")
  expect(await screen.findByRole("heading", { name: "This form is closed" })).toBeTruthy()
  expect(await isShown("We’re full this month.")).toBe(true)
})

it("shows a closed form’s own words", async () => {
  await openPage(`${cafeOrigin}/how-did-it-go`)
  expect(await screen.findByRole("heading", { name: "This form is closed" })).toBeTruthy()
})

it("refuses files that a question doesn’t take", async () => {
  await openPage("/f/harbor-repair/whats-broken")
  await addFiles(/^Add a photo/, pdf("manual.pdf"))
  expect(await isShown("This one isn’t a photo. Choose a photo.")).toBe(true)
  await press("Send")
  expect(await isShown("“manual.pdf” can’t be added. Remove it to go on.")).toBe(true)
  await press("Remove manual.pdf")
  await waitFor(() => expect(screen.queryByText(/^“manual.pdf”/)).toBeNull())
  await addFiles(/^Add a photo/, photo("huge.png", 11 * 1024 * 1024))
  expect(await isShown(/^This one is 11 MB\. Choose one under/)).toBe(true)
})

it("takes a file away again, and tries one that failed again", async () => {
  await openPage("/f/harbor-repair/whats-broken")
  await addFiles(/^Add a photo/, photo("one.png"))
  expect(await isShown("one.png")).toBe(true)
  await press("Remove one.png")
  await waitFor(() => expect(screen.queryByText("one.png")).toBeNull())
  goOffline()
  await addFiles(/^Add a photo/, photo("two.png"))
  expect(await isShown("It didn’t go through. Check your connection, and try again.")).toBe(true)
  allow()
  await press("Send")
  expect(await isShown("“two.png” isn’t in yet. Try it again, or remove it.")).toBe(true)
  await press("Try adding two.png again")
  await waitFor(() => expect(screen.queryByText(/^It didn’t go through/)).toBeNull())
  await screen.findByRole("button", { name: "Add another" })
})

it("sends once a photo that’s still going up is in", async () => {
  const { id } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  const upload = Promise.withResolvers<undefined>()
  currentBrowser().answerFirst = ({ url }) => (url.includes("/attachments/") ? upload.promise : undefined)
  await addFiles(/^Add a photo/, photo("slow.png"))
  await press("Send")
  await screen.findByRole("button", { name: "It sends when the photo is in" })
  await press("It sends when the photo is in")
  upload.resolve(undefined)
  expect(await isShown("Thank you, Sam")).toBe(true)
  expect(
    Object.values((await newest(id)).answers)
      .flat()
      .some((row) => row?.words === "slow.png")
  ).toBe(true)
})

it("asks every kind of question", async () => {
  const id = await ask(
    newQuestion({ kind: "number", id: "q_age", title: "How old are you?", lowest: 16, highest: 99 }),
    newQuestion({ kind: "date", id: "q_day", title: "Which day?", firstDay: "2027-01-10", lastDay: "2027-01-31" }),
    newQuestion({
      kind: "dropdown",
      id: "q_size",
      title: "Shirt size",
      options: [newOption("Small"), newOption("Large")]
    }),
    newQuestion({
      kind: "severalChoices",
      id: "q_help",
      title: "What can you do?",
      isRequired: true,
      options: [newOption("Cook"), newOption("Drive"), newOption("Sew")]
    }),
    newQuestion({ kind: "file", id: "q_cv", title: "Your papers", accepts: "documents" }),
    newQuestion({ kind: "rating", id: "q_love", title: "How keen are you?", shape: "stars" })
  )
  await openPage("/f/harbor-repair/volunteer")
  await type("How old are you?", "12")
  await user.tab()
  expect(await isShown(/16/)).toBe(true)
  await type("How old are you?", "34")
  await press(/^Which day\?/)
  // The calendar starts on one of its days.
  await waitFor(() => expect(document.activeElement?.hasAttribute("data-day")).toBe(true))
  await press(/January 20/)
  expect(await isShown("Wednesday, January 20")).toBe(true)
  await pickOption("Shirt size", "Large")
  await press("Send")
  expect(await isShown("One thing to fix before it’s sent")).toBe(true)
  await click(screen.getByRole("checkbox", { name: "Cook" }))
  await click(screen.getByRole("checkbox", { name: "Sew" }))
  await click(screen.getByRole("checkbox", { name: "Cook" }))
  await click(screen.getByRole("checkbox", { name: "Cook" }))
  await addFiles(/^Your papers/, pdf("papers.pdf"))
  expect(await isShown("papers.pdf")).toBe(true)
  await press("Send")
  expect(await isShown("Thank you")).toBe(true)
  const { answers } = await newest(id)
  expect(answers["q_age"]).toMatchObject([{ value: "34" }])
  expect(answers["q_day"]).toMatchObject([{ value: "2027-01-20" }])
  expect(answers["q_size"]).toMatchObject([{ words: "Large" }])
  expect(answers["q_help"]?.map(({ words }) => words).toSorted()).toEqual(["Cook", "Sew"])
  expect(answers["q_cv"]).toMatchObject([{ words: "papers.pdf" }])
})

/** Sends an answer, and opens its private link in the same browser. */
async function openOwn() {
  const { id } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  await press("Send")
  expect(await isShown("Thank you, Sam")).toBe(true)
  const link = screen.getByRole("link", { name: "Change your answer" }).getAttribute("href")!
  await openLink(link)
  return { id, link }
}

/** Follows a private link, which gives this browser access and leads to the answer. */
async function openLink(link: string) {
  const response = await answer(link)
  await openAgain(response.headers.get("location")!)
}

it("changes an answer that was sent, and shows the team what it was", async () => {
  const { id } = await openOwn()
  expect(valueOf("What are you bringing?")).toBe("A toaster")
  await type("What are you bringing?", "Two toasters")
  await press("Save changes")
  await screen.findByRole("heading", { name: "Your changes are saved" })
  const { answers, changedAt, number } = await newest(id)
  expect(number).toBe(39)
  expect(changedAt).not.toBeNull()
  expect(answers["q_thing"]).toMatchObject([{ value: "Two toasters" }])
  expect(
    await db
      .select()
      .from(formAnswerChange)
      .where(and(eq(formAnswerChange.questionId, "q_thing"), eq(formAnswerChange.before, "A toaster")))
  ).toHaveLength(1)
  await press("Change it again")
  await press("Leave it as it was")
  await screen.findByRole("heading", { name: "Your answer is as it was" })
  await press("Change your answer")
})

it("doesn’t change an answer once the form is closed", async () => {
  const { id } = await openOwn()
  await type("What are you bringing?", "Nothing")
  await db.update(form).set({ status: "closed" }).where(eq(form.id, id))
  await press("Save changes")
  expect(await isShown("The form is closed, so your answer can’t be changed now.")).toBe(true)
  expect((await newest(id)).answers["q_thing"]).toMatchObject([{ value: "A toaster" }])
})

it("only opens an answer with its own link", async () => {
  const { id } = await sampleForm("whats-broken")
  const { id: responseId } = await newest(id)
  await openPage(`/f/harbor-repair/whats-broken/answers/${responseId}`)
  expect(await screen.findByRole("heading", { name: "This answer doesn’t open here" })).toBeTruthy()
})

it("says when there’s no form at an address", async () => {
  await openPage("/f/harbor-repair/nope")
  await screen.findByRole("heading", { name: "There’s no form here" })
  expect(screen.getByRole("link", { name: "Write to Harbor Repair Café" }).getAttribute("href")).toBe(
    "mailto:hello@harbor-repair.example.com"
  )
  await openPage(`${cafeOrigin}/`)
  expect(await isShown(/Harbor Repair Café/)).toBe(true)
  await openPage("/f/nobody/nope")
  expect(await isShown("There’s nothing here")).toBe(true)
})

it("shows whose form it is on a form’s own domain", async () => {
  await openPage(`${cafeOrigin}/volunteer`)
  await screen.findByRole("heading", { name: "Volunteer on a Saturday" })
  expect(screen.getByRole("link", { name: "Harbor Repair Café privacy" }).getAttribute("href")).toBe(
    "https://harbor-repair.example.com/privacy"
  )
})

it("swaps the photo of an answer that was sent", async () => {
  const { id } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  await addFiles(/^Add a photo/, photo("before.png"))
  expect(await isShown("before.png")).toBe(true)
  await press("Send")
  expect(await isShown("Thank you, Sam")).toBe(true)
  await openLink(screen.getByRole("link", { name: "Change your answer" }).getAttribute("href")!)
  await press("Remove before.png")
  await addFiles(/^Add a photo/, photo("after.png"))
  expect(await isShown("after.png")).toBe(true)
  await press("Save changes")
  await screen.findByRole("heading", { name: "Your changes are saved" })
  const { id: responseId, answers } = await newest(id)
  const names = Object.values(answers).flatMap((rows) => rows?.map(({ words }) => words) ?? [])
  expect(names).toContain("after.png")
  expect(names).not.toContain("before.png")
  const files = await filesOf("response", [responseId])
  expect(files.get(responseId)?.map(({ name }) => name)).toEqual(["after.png"])
})

it("says what the site finds wrong in an answer", async () => {
  const { versionId, draft } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await fillIn()
  // The form this answer is checked against asks for more than the page knows.
  const questions = draft.questions.map((question) => ({ ...question, isRequired: true }))
  await db
    .update(formVersion)
    .set({ content: { ...draft, questions } })
    .where(eq(formVersion.id, versionId!))
  await press("Send")
  expect(await isShown(/things to fix before it’s sent$/)).toBe(true)
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/^What’s wrong with it\?/)))
})

it("keeps how far someone is in sight on a phone", async () => {
  let look = (_isInSight: boolean) => undefined as void
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(tell: (entries: object[]) => void) {
        look = (isInSight) => tell([{ isIntersecting: isInSight }])
      }
      observe = () => undefined
      disconnect = () => undefined
    }
  )
  await openPage("/f/harbor-repair/whats-broken", null, { isPhone: true })
  await type("What are you bringing?", "A toaster")
  const bar = () => document.querySelector(".form-progress")
  expect(bar()).toBeNull()
  act(() => look(false))
  await waitFor(() => expect(bar()?.textContent).toBe("What’s broken?1 of 7 answered"))
  vi.unstubAllGlobals()
})

it("leads from a short link to its form, until it’s turned off", async () => {
  const opened = await answer("/s/library")
  expect(opened.status).toBe(302)
  expect(opened.headers.get("location")).toContain("/whats-broken?via=library")
  await db.update(btapShortLinksLink).set({ enabled: false }).where(eq(btapShortLinksLink.code, "library"))
  await openPage("/s/library")
  await screen.findByRole("heading", { name: "This link is off" })
  expect(await isShown(/^Harbor Repair Café turned it off/)).toBe(true)
})

it("says when a short link doesn’t open anything", async () => {
  expect((await answer("/s/nope")).status).toBe(404)
  await openPage("/s/nope")
  await screen.findByRole("heading", { name: "This link doesn’t open anything" })
})

it("follows a form to its new address", async () => {
  const { id, orgId } = await sampleForm("whats-broken")
  await db.insert(formAddress).values({ orgId, slug: "fix-it", formId: id })
  const router = await openPage("/f/harbor-repair/fix-it?via=library")
  await screen.findByRole("heading", { name: "What’s broken?" })
  expect(router.state.location.href).toBe("/f/harbor-repair/whats-broken?via=library")
})

it("finds an answer in a long list by its words", async () => {
  const cities = ["Bristol", "Bath", "Cardiff", "Exeter", "Gloucester", "Newport", "Plymouth", "Swindon", "Taunton"]
  const id = await ask(
    newQuestion({ kind: "dropdown", id: "q_city", title: "Your city", options: cities.map((city) => newOption(city)) }),
    newQuestion({
      kind: "dropdown",
      id: "q_size",
      title: "Shirt size",
      isRequired: true,
      options: [newOption("Small"), newOption("Large")]
    }),
    newQuestion({ kind: "date", id: "q_day", title: "Which day?", firstDay: "2028-02-10" })
  )
  await openPage("/f/harbor-repair/volunteer")
  await user.type(screen.getByRole("combobox", { name: "Your city" }), "swin")
  await click(await screen.findByRole("option", { name: "Swindon" }))
  await click(screen.getByRole("combobox", { name: /^Shirt size/ }))
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Small", "Large"])
  await click(screen.getByRole("option", { name: "Small" }))
  await press(/^Which day\?/)
  await waitFor(() => expect(document.activeElement?.hasAttribute("data-day")).toBe(true))
  await press(/February 14/)
  expect(await isShown("Monday, February 14, 2028")).toBe(true)
  await press("Send")
  expect(await isShown("Thank you")).toBe(true)
  expect((await newest(id)).answers).toMatchObject({
    q_city: [{ words: "Swindon" }],
    q_size: [{ words: "Small" }],
    q_day: [{ value: "2028-02-14" }]
  })
})

it("starts over when what the browser kept can’t be read", async () => {
  const { id } = await sampleForm("whats-broken")
  await openPage("/f/harbor-repair/whats-broken")
  await type("What are you bringing?", "A toaster")
  await waitFor(() => expect(localStorage.length).toBe(1))
  expect(localStorage.key(0)).toContain(id)
  localStorage.setItem(localStorage.key(0)!, "{")
  await openAgain("/f/harbor-repair/whats-broken")
  await waitFor(() => expect(valueOf("What are you bringing?")).toBe(""))
})
