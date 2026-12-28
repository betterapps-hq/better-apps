/// <reference types="vite/client" />
import "./site"
import { definePreview } from "@buildkitgg/storybook-config/preview"
import { useEffect } from "react"
import { configure, expect, mocked, spyOn } from "storybook/test"
import "../src/styles.css"
import { theme } from "../src/ui"
import { bringClock } from "../test/clock"
import { storyClock } from "./clock"
import { stayHere } from "./leaving"
import { api, connectSite } from "./network"
import { settled } from "./settled"

// A busy computer can take longer than the second that a story waits for something.
configure({ asyncUtilTimeout: 15_000 })

export default definePreview({
  parameters: {
    layout: "padded",
    a11y: {
      test: "error",
      config: {
        rules: [
          // Browsers read an empty title out as its placeholder, which comes from CSS. The check doesn't know of those.
          { id: "empty-heading", selector: "h1:not([data-placeholder])" }
        ]
      }
    }
  },
  initialGlobals: { theme: "light" },
  globalTypes: {
    theme: {
      description: "The app's appearance",
      toolbar: {
        title: "Appearance",
        icon: "mirror",
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" }
        ],
        dynamicTitle: true
      }
    }
  },
  beforeAll: async () => {
    bringClock(storyClock)
    stayHere()
    await connectSite()
  },
  beforeEach: () => {
    spyOn(console, "error")
    return () => api.reset()
  },
  afterEach: async () => {
    // The accessibility check comes after this, so it sees what a page shows and not what stands in for it.
    await settled()
    // React and Base UI say what's wrong with a component. A request that failed is logged with its error.
    const complaints = mocked(console.error).mock.calls.filter((said) => !said.some((part) => part instanceof Error))
    expect(complaints).toEqual([])
  },
  decorators: [
    (Story, { globals }) => {
      const chosen: unknown = globals["theme"]
      useEffect(() => theme.start(), [])
      useEffect(() => theme.setTheme(chosen === "dark" ? "dark" : "light"), [chosen])
      return <Story />
    }
  ]
})
