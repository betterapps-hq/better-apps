import { createMemoryHistory, RouterProvider } from "@tanstack/react-router"
import { getRouter } from "../src/router"
import { Route as root } from "../src/routes/__root"
import { AppShell } from "../src/shell/AppShell"
import { newBrowser, type Browser } from "../test/browser"
import { appOrigin } from "../test/origins"
import { sampleForm, signInAs, type Person } from "../test/samples"
import { fits } from "./fits"
import { settled } from "./settled"

// Storybook has the document already, so the root only brings what's around a page.
Object.assign(root.options, { shellComponent: AppShell })

export interface PageArgs extends Pick<Browser, "answerFirst"> {
  /** Who's signed in. Without someone, it's a visitor. */
  who?: Person
  /** Where the page is, or a way to find out, which can change something first. */
  address: string | (() => string | Promise<string>)
}

/** Opens a page of the app at its address, in a new browser. */
async function openPage({ who, address, answerFirst }: PageArgs) {
  // Finding the address can already leave something in the browser, such as the right to change an answer.
  const browser = newBrowser(appOrigin)
  localStorage.clear()
  const url = new URL(typeof address === "string" ? address : await address(), appOrigin)
  if (who) {
    await signInAs(who)
  }
  browser.answerFirst = answerFirst
  const router = getRouter()
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: [`${url.pathname}${url.search}`] }),
    origin: url.origin
  })
  await router.load()
  return { router }
}

/** The address of a page of one of the sample forms. */
export const ofForm = (slug: Parameters<typeof sampleForm>[0], path: string) => async () =>
  `/forms/${(await sampleForm(slug)).id}/${path}`

/** A story's window, as large as a phone's. */
export const onPhone = { viewport: { value: "phone", isRotated: false } }

/** As large as a tablet that's held upright. */
export const onTablet = { viewport: { value: "tablet", isRotated: false } }

/** As large as the smallest window with both sides of a page. */
export const onLaptop = { viewport: { value: "laptop", isRotated: false } }

/** Where most buttons in the bar over a form start to have words. */
export const onComputer = { viewport: { value: "computer", isRotated: false } }

/** Where the longest ones have them too. */
export const onWideComputer = { viewport: { value: "wide", isRotated: false } }

/** What the stories of a whole page share. */
export const page = {
  parameters: { layout: "fullscreen", controls: { disable: true } },
  loaders: [({ args }: { args: PageArgs }) => openPage(args)],
  // The accessibility check comes after this, so it sees the page and not a placeholder.
  afterEach: async () => {
    await settled()
    await fits()
  },
  render: (_args: PageArgs, { loaded }: { loaded: Record<string, unknown> }) => (
    <RouterProvider router={(loaded as Awaited<ReturnType<typeof openPage>>).router} />
  )
}
