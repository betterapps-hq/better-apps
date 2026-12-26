import { screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vite-plus/test"
import { click, openPage, press, type } from "../../test/page"
import { openStudio, stopTheClock } from "../../test/studio"

stopTheClock()

describe("the form for a new event type", () => {
  it("puts it on the booking page", async () => {
    const studio = await openStudio()
    const router = await openPage(studio, "/event-types/new", "ada")
    await screen.findByLabelText("Name")
    type("Name", "Singing lesson")
    await press("Create event type")
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/event-types\/(?!new)/))

    await openPage(studio, "/book/hollis-street", null)
    click(await screen.findByRole("button", { name: /Singing lesson/ }))
    expect(await screen.findByRole("list", { name: /Free times/ })).toBeTruthy()
  })
})
