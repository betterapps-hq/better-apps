import { toast } from "@buildkitgg/shadcn"
import { form, formVersion } from "@schema"
import { screen, waitFor, within } from "@testing-library/react"
import { expect, it, vi } from "vite-plus/test"
import { db, eq } from "void/db"
import { addFiles, pdf, photo } from "../../test/files"
import {
  allow,
  click,
  follow,
  openAgain,
  openPage,
  pickFrom,
  pickOption,
  press,
  refuse,
  isShown,
  type,
  user,
  valueOf
} from "../../test/page"
import { sampleForm } from "../../test/samples"
import { startWithSamples } from "../../test/startWithSamples"
import { newOption, newQuestion, type Question } from "../questions/question"

startWithSamples()

/** Opens the editor of a sample form, or of a new blank one. */
async function edit(slug: Parameters<typeof sampleForm>[0] | "new", isPhone = false) {
  if (slug === "new") {
    await openPage("/new", "Alex", { isPhone })
    await press(/^Blank/)
    await screen.findByLabelText("The form’s name")
    const made = (await db.select().from(form)).find(({ draft }) => draft.name === "")
    return made!.id
  }
  const { id } = await sampleForm(slug)
  await openPage(`/forms/${id}/questions`, "Alex", { isPhone })
  return id
}

/** Has a form ask only these. */
async function askOnly(slug: Parameters<typeof sampleForm>[0], questions: Question[]) {
  const { id, draft } = await sampleForm(slug)
  await db
    .update(form)
    .set({ draft: { ...draft, questions } })
    .where(eq(form.id, id))
}

const numbered = (length: number, word: string) => Array.from({ length }, (_, index) => `${word} ${index + 1}`)

async function draftOf(id: string) {
  const [found] = await db.select().from(form).where(eq(form.id, id))
  return found!.draft
}

/** What's saved, once everything is. */
async function saved(id: string) {
  expect(await isShown("Saved")).toBe(true)
  return draftOf(id)
}

const titles = ({ questions }: Awaited<ReturnType<typeof draftOf>>) => questions.map(({ title }) => title)

it("builds a form from nothing, and publishes it", async () => {
  const id = await edit("new")
  await press("Publish")
  expect(await isShown("Give your form a name before you publish it")).toBe(true)
  await type("The form’s name", "Bake sale")
  await type("What it’s for", "Tell us what you bring.")
  await press("Publish")
  expect(await isShown("Ask at least one question before you publish it")).toBe(true)
  await user.type(screen.getByLabelText("Question"), "What will you bring?{Enter}")
  await user.type(screen.getByLabelText("Question"), "Which size is it?")
  expect(await isShown(/^This looks like one choice/)).toBe(true)
  await press("Done")
  await press("Publish")
  expect(await isShown("Add an option to “Which size is it?” before you publish it")).toBe(true)
  await user.type(screen.getByLabelText("Option 1"), "Small{Enter}Large")
  await press("Publish")
  expect(await isShown("Your form is open")).toBe(true)
  expect(titles(await draftOf(id))).toEqual(["What will you bring?", "Which size is it?"])
  expect(await db.select().from(formVersion).where(eq(formVersion.formId, id))).toHaveLength(1)
  const [made] = await db.select().from(form).where(eq(form.id, id))
  expect(made).toMatchObject({ slug: "bake-sale", status: "open" })
})

it("changes everything about a question", async () => {
  const id = await edit("volunteer")
  await press(/^Your name/)
  await type("Question", "What’s your name?")
  await type("Help text", "So we know who comes.")
  await type("Example", "Alex Moreno")
  await click(screen.getByRole("switch", { name: /answer/i }))
  await press("Move down")
  await press("Duplicate")
  const { questions } = await saved(id)
  expect(questions.filter(({ title }) => title === "What’s your name?")).toHaveLength(2)
  expect(questions[1]).toMatchObject({ help: "So we know who comes.", example: "Alex Moreno", isRequired: false })
  await press("Move up")
  await press("Delete")
  expect(await isShown(/is deleted|Deleted/)).toBe(true)
  await press("Undo")
  await waitFor(async () => expect((await draftOf(id)).questions).toHaveLength(questions.length))
})

it("has the settings of each kind of question", async () => {
  const id = await edit("volunteer")
  await press(/^Your name/)
  await pickOption("Kind of question", "Number")
  await type("Lowest", "2")
  await type("Highest", "8")
  expect((await saved(id)).questions[0]).toMatchObject({ kind: "number", lowest: 2, highest: 8 })
  await pickOption("Kind of question", "Date")
  await screen.findByText("First day")
  await pickOption("Kind of question", "Rating")
  await press("Hearts")
  await pickOption("Kind of question", "File")
  await press("Documents")
  expect(await isShown(/^Up to 10 files in an answer, 10 MB each/)).toBe(true)
  expect((await saved(id)).questions[0]).toMatchObject({ kind: "file", accepts: "documents", shape: "hearts" })
  await pickOption("Kind of question", "Several choices")
  await screen.findByLabelText("Option 1")
})

it("changes the options of a choice", async () => {
  const id = await edit("whats-broken")
  await press(/^What kind of thing is it\?/)
  await press(/^Picture for Kitchen, /)
  await click(await screen.findByRole("menuitem", { name: "No picture" }))
  await press("Remove Bike")
  await press("Add an option")
  await user.click(screen.getByLabelText("Option 5"))
  await user.paste("- Garden tool\n- Musical instrument")
  screen.getByRole("button", { name: /^Move Kitchen, 1 of/ }).focus()
  await user.keyboard("{ArrowDown}")
  const { options } = (await saved(id)).questions[1]!
  expect(options.map(({ label }) => label)).toEqual([
    "Lamp or light",
    "Kitchen",
    "Clothes or toys",
    "Something else",
    "Garden tool",
    "Musical instrument"
  ])
  expect(options[1]?.icon).toBeNull()
  await user.clear(screen.getByLabelText("Option 6"))
  await user.keyboard("{Backspace}")
  expect(screen.queryByLabelText("Option 6")).toBeNull()
})

it("moves questions with the arrow keys", async () => {
  const id = await edit("whats-broken")
  screen.getByRole("button", { name: "Move Your email, 7 of 8, with the arrow keys" }).focus()
  await user.keyboard("{ArrowUp}{ArrowDown}{ArrowDown}{ArrowDown}x")
  await waitFor(async () => expect(titles(await draftOf(id)).at(-1)).toBe("Your email"))
})

it("makes a question of each line that’s pasted", async () => {
  const id = await edit("volunteer")
  const before = (await draftOf(id)).questions.length
  screen.getByRole("button", { name: "Add a question" }).focus()
  await user.paste("1. How many people come?\n2. Your birthday\n3. Tell us about yourself")
  await waitFor(async () => expect((await draftOf(id)).questions).toHaveLength(before + 3))
  expect((await draftOf(id)).questions.slice(-3).map(({ kind }) => kind)).toEqual(["number", "date", "longText"])
})

/** Opens the editor of a form with so many questions. */
async function editLong(length: number) {
  await askOnly(
    "volunteer",
    numbered(length, "Part").map((title) => newQuestion({ title }))
  )
  return edit("volunteer")
}

it("takes as many questions as a form can have", async () => {
  const id = await editLong(98)
  screen.getByRole("button", { name: "Add a question" }).focus()
  await user.paste(`${"Long".repeat(60)}\nYour shift\nYour email\nYour birthday`)
  expect(await isShown("Added 2 of 4 questions. A form can have up to 100.")).toBe(true)
  expect(await isShown("This form has 100 questions, the most it can have.")).toBe(true)
  expect(screen.queryByRole("button", { name: "Add a question" })).toBeNull()
  const { questions } = await saved(id)
  expect(questions).toHaveLength(100)
  expect(questions.slice(-2).map(({ title }) => title)).toEqual(["Long".repeat(50), "Your shift"])
})

it("never brings a question back that makes it too many", async () => {
  // The message with "Undo" stays, however long a busy computer takes for the rest.
  const { add } = toast
  using _stays = vi.spyOn(toast, "add").mockImplementation((message) => add({ ...message, timeout: 0 }))
  const id = await editLong(100)
  await press(/^Part 100/)
  expect((await screen.findByRole<HTMLButtonElement>("button", { name: "Duplicate" })).disabled).toBe(true)
  await press("Delete")
  screen.getByRole("button", { name: "Add a question" }).focus()
  await user.paste("Your car\nYour bike")
  expect(await isShown("This form has 100 questions, the most it can have.")).toBe(true)
  await click(screen.getByText("Undo"))
  await waitFor(async () => expect(titles(await draftOf(id)).slice(-2)).toEqual(["Part 99", "Your car"]))
  expect((await draftOf(id)).questions).toHaveLength(100)
})

it("never drops an option to make place for another", async () => {
  const options = numbered(48, "Tool").map((label) => newOption(label))
  await askOnly("volunteer", [newQuestion({ kind: "dropdown", title: "Which tool?", options })])
  const id = await edit("volunteer")
  await press(/^Which tool\?/)
  await click(await screen.findByLabelText("Option 1"))
  await user.paste("Saw\nHammer\nDrill")
  expect(await isShown("Added 2 of 3 options. A question can have up to 50.")).toBe(true)
  await user.type(screen.getByLabelText("Option 2"), "{Enter}")
  const [question] = (await saved(id)).questions
  const labels = question!.options.map(({ label }) => label)
  expect(labels).toEqual(["Tool 1", "Saw", "Hammer", ...numbered(48, "Tool").slice(1)])
})

it("lists what’s different before it’s published", async () => {
  const id = await edit("whats-broken")
  await press("Publish 2 changes")
  expect(await isShown("Publish 2 changes?")).toBe(true)
  await press("Not yet")
  await press("Publish 2 changes")
  await click(await screen.findByRole("button", { name: "Publish" }))
  expect(await isShown("Published. People see it now.")).toBe(true)
  await waitFor(() => expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull())
  const versions = await db.select().from(formVersion).where(eq(formVersion.formId, id))
  expect(versions.at(-1)?.content).toEqual(await draftOf(id))
})

it("goes back to what people see", async () => {
  const id = await edit("whats-broken")
  const [published] = (await db.select().from(formVersion).where(eq(formVersion.formId, id))).slice(-1)
  await press("Publish 2 changes")
  await press("Drop both changes")
  await waitFor(async () => expect(await draftOf(id)).toEqual(published?.content))
})

it("shows a number’s limits as they are after the changes to them are dropped", async () => {
  const { id, versionId, draft } = await sampleForm("volunteer")
  const questions = [newQuestion({ kind: "number", title: "How many?", isRequired: true, lowest: 1 })]
  await askOnly("volunteer", questions)
  await db
    .update(formVersion)
    .set({ content: { ...draft, questions } })
    .where(eq(formVersion.id, versionId!))
  await edit("volunteer")
  await press(/^How many\?/)
  await waitFor(() => expect(valueOf("Lowest")).toBe("1"))
  await type("Lowest", "-2.5")
  await type("Highest", "8")
  expect((await saved(id)).questions[0]).toMatchObject({ lowest: -2.5, highest: 8 })
  await press(/^Publish \d* ?changes?$/)
  await press(/^Drop /)
  await waitFor(() => expect(valueOf("Lowest")).toBe("1"))
  expect(valueOf("Highest")).toBe("")
})

it("changes the thank-you page", async () => {
  const id = await edit("volunteer")
  await press(/^Thank-you page/)
  await type("Message on the thank-you page", "See you soon!")
  await click(screen.getByRole("switch", { name: "Show what they answered" }))
  await click(screen.getByRole("switch", { name: "They can change it until the form closes" }))
  expect((await saved(id)).thanks).toMatchObject({
    message: "See you soon!",
    showsAnswers: false,
    allowsChanges: false
  })
})

it("gives a form a cover and its own color", async () => {
  const id = await edit("volunteer")
  await press(/^Cover/)
  await addFiles(/photo$/, pdf("plan.pdf"))
  expect(await isShown(/Pick a photo|photo/i)).toBe(true)
  await addFiles(/photo$/, photo("garden.png"))
  await waitFor(async () => expect((await draftOf(id)).coverFileId).toBeTruthy())
  await press("No photo")
  await click(screen.getByRole("radio", { name: /^Green/ }))
  await waitFor(async () => expect(await draftOf(id)).toMatchObject({ coverFileId: null, color: "#0A7053" }))
  await press(/^Your brand color/)
  await waitFor(async () => expect((await draftOf(id)).color).toBeNull())
})

it("shows the form on a computer too, and while it’s edited", async () => {
  await edit("volunteer")
  await press("Computer")
  const stage = screen.getByRole("complementary", { name: "How people see it" })
  await type("The form’s name", "Help us on Saturday")
  expect(await within(stage).findByRole("heading", { name: "Help us on Saturday" })).toBeTruthy()
  await press("Phone")
})

it("says when a change can’t be saved, and saves it later", async () => {
  const id = await edit("volunteer")
  refuse("/_serverFn/", "Not now.")
  await type("The form’s name", "Help out")
  expect(await isShown(/^Not saved/)).toBe(true)
  allow()
  await press("Try again")
  await waitFor(async () => expect((await draftOf(id)).name).toBe("Help out"))
})

it("edits on a phone, one question at a time", async () => {
  const id = await edit("volunteer", true)
  await press(/^Your name/)
  await type("Question", "Who are you?")
  await press("Move down")
  await pickFrom("More for this question", "Duplicate")
  await press("Done")
  expect(titles(await saved(id)).filter((title) => title === "Who are you?")).toHaveLength(2)
  await press("Add a question")
  const sheet = await screen.findByRole("dialog", { name: "Add a question" })
  await user.type(within(sheet).getByLabelText("Question"), "How old are you?")
  expect(await isShown(/^This looks like a number/)).toBe(true)
  await press("All kinds")
  await press("Add the question")
  expect(titles(await saved(id)).at(-1)).toBe("How old are you?")
  await press(/^How old are you\?/)
  await pickFrom("More for this question", "Delete")
  await waitFor(async () => expect(titles(await draftOf(id))).not.toContain("How old are you?"))
  await press(/^Thank-you page/)
  await type("Message on the thank-you page", "Thanks!")
})

it("opens the form the way people see it from its menu on a phone", async () => {
  await edit("whats-broken", true)
  await pickFrom("More for What’s broken?", "See it with your changes")
  expect(await screen.findByRole("dialog")).toBeTruthy()
})

it("says when a form isn’t there", async () => {
  await openPage("/forms/nope/questions", "Alex")
  expect(await isShown("There’s nothing here")).toBe(true)
  await follow("Go to your forms")
  await openAgain("/")
})

it("puts an answer in the title of the thank-you page", async () => {
  const id = await edit("volunteer")
  await press(/^Thank-you page/)
  const title = () => screen.getByLabelText<HTMLInputElement>("Title of the thank-you page")
  await type("Title of the thank-you page", "See you,")
  await pickFrom("An answer", "Your name")
  await waitFor(() => expect(title().value).toBe("See you, {Your name}"))
  await user.type(title(), "!")
  const [name] = (await saved(id)).questions
  expect((await draftOf(id)).thanks.title).toBe(`See you, {${name!.id}}!`)
  // One press takes the exclamation mark, and one the whole answer.
  await user.keyboard("{Backspace}{Backspace}")
  await waitFor(() => expect(title().value).toBe("See you, "))
})

it("limits which days people can pick", async () => {
  const id = await edit("volunteer")
  await press(/^Your name/)
  await pickOption("Kind of question", "Date")
  await press(/^First day/)
  await waitFor(() => expect(document.activeElement?.hasAttribute("data-day")).toBe(true))
  await press(/January 16/)
  await press(/^Last day/)
  await waitFor(() => expect(document.activeElement?.hasAttribute("data-day")).toBe(true))
  await press(/January 30/)
  await waitFor(async () =>
    expect((await draftOf(id)).questions[0]).toMatchObject({ firstDay: "2027-01-16", lastDay: "2027-01-30" })
  )
})

it("leaves out a question that was never written", async () => {
  const id = await edit("volunteer")
  const before = titles(await draftOf(id))
  await press("Add a question")
  await press(/^Your name/)
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Question").value).toBe("Your name"))
  expect(titles(await saved(id))).toEqual(before)
})

it("gives a question back that was typed but not added on a phone", async () => {
  const id = await edit("volunteer", true)
  await press("Add a question")
  const sheet = await screen.findByRole("dialog", { name: "Add a question" })
  await user.type(within(sheet).getByLabelText("Question"), "Which size is it?")
  await user.keyboard("{Escape}")
  expect(await isShown("“Which size is it?” is deleted")).toBe(true)
  await press("Undo")
  await waitFor(async () => expect(titles(await draftOf(id))).toContain("Which size is it?"))
})

it("puts a pasted list after an option that has words", async () => {
  const id = await edit("whats-broken")
  await press(/^What kind of thing is it\?/)
  const first = screen.getByLabelText("Option 1")
  await user.click(first)
  await user.paste(" sink")
  await user.paste("Garden tool\nMusical instrument")
  const labels = async () => (await draftOf(id)).questions[1]!.options.map(({ label }) => label)
  await waitFor(async () =>
    expect((await labels()).slice(0, 3)).toEqual(["Kitchen sink", "Garden tool", "Musical instrument"])
  )
  await press("Remove Kitchen sink")
  await waitFor(async () => expect((await labels())[0]).toBe("Garden tool"))
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Option 1")))
})

it("makes options of a list that’s pasted into a new question", async () => {
  const id = await edit("volunteer")
  await press("Add a question")
  await user.click(screen.getByLabelText("Question"))
  await user.paste("What do you like?")
  await waitFor(async () => expect(titles(await draftOf(id)).at(-1)).toBe("What do you like?"))
  await user.clear(screen.getByLabelText("Question"))
  await user.paste("1. Your name\n2. Your email")
  await waitFor(async () => expect(titles(await draftOf(id)).slice(-2)).toEqual(["Your name", "Your email"]))
})

it("keeps how the form is shown when the same one is pressed again", async () => {
  await edit("volunteer")
  await press("Phone")
  expect(screen.getByRole("button", { name: "Phone" }).getAttribute("aria-pressed")).toBe("true")
})

it("saves right away when someone leaves the page", async () => {
  const id = await edit("volunteer")
  await type("The form’s name", "Help")
  window.dispatchEvent(new Event("pagehide"))
  window.dispatchEvent(new Event("online"))
  await waitFor(async () => expect((await draftOf(id)).name).toBe("Help"))
})

it("closes what covers the page on a phone with the Escape key", async () => {
  await edit("whats-broken", true)
  await press(/^What kind of thing is it\?/)
  await screen.findByRole("dialog")
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await pickFrom("More for What’s broken?", "See it with your changes")
  await screen.findByRole("heading", { name: "With your changes" })
  await user.keyboard("{Escape}")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await pickFrom("More for What’s broken?", "See it with your changes")
  await press("Close")
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
})
