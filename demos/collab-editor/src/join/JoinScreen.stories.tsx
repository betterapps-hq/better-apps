import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, waitFor } from "storybook/test"
import { writeElsewhere } from "../../.storybook/others"
import { page, type PageArgs } from "../../.storybook/page"
import { addSamplePages } from "../../.storybook/samples"
import { Browser } from "../../test/browser"
import { changeLinks, type OpenDay } from "../../test/openDay"
import { network } from "../../test/workers/sockets"

/** Opens an invite link in the browser of whoever looks, and says where it leads. */
async function follow(browser: Browser, link: string) {
  const { headers } = await browser.fetch(link)
  const { pathname } = new URL(headers.get("location") ?? "", "https://pages.localhost")
  return pathname
}

const visitor = async ({ links }: OpenDay, browser: Browser) => {
  await addSamplePages("open-day-order")
  return follow(browser, links.writer)
}

const meta = { title: "Pages/Join a space", ...page, args: { who: null, open: visitor } } satisfies Meta<PageArgs>

export default meta
type Story = StoryObj<PageArgs>

export const NobodyInThere: Story = {}

export const PeopleWritingInThere: Story = {
  args: {
    open: async (day, browser) => {
      const address = await visitor(day, browser)
      await writeElsewhere(day.grace, "open-day-order", "if Ada remembers")
      return address
    }
  },
  play: async ({ canvas }) => {
    await waitFor(() => expect(canvas.getByText("Grace is writing")).toBeVisible())
  }
}

export const OnlyWithAnAccount: Story = {
  args: {
    open: async (day, browser) => {
      await changeLinks({ metadata: { role: "writer", guests: false } })
      return visitor(day, browser)
    }
  }
}

export const SignedInAlready: Story = { args: { who: "noor" } }

export const InTheSpaceAlready: Story = { args: { who: "grace" } }

export const LinkDoesNotWork: Story = { args: { open: () => "/join" } }

export const JoinsAsAGuest: Story = {
  play: async ({ canvas, userEvent }) => {
    const name = await canvas.findByRole("textbox", { name: "Your name" })
    network.pullTheCable()
    await userEvent.type(name, "Mary Jackson{Enter}")
    expect(await canvas.findByRole("alert")).toBeVisible()
    expect(name).toHaveValue("Mary Jackson")

    network.putTheCableBack()
    await userEvent.click(await canvas.findByRole("button", { name: "Join as a guest" }))

    expect(await canvas.findByRole("heading", { name: "Open day" })).toBeVisible()
    expect(await canvas.findByRole("button", { name: /^Account: Mary Jackson/ })).toBeVisible()
  }
}
