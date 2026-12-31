/// <reference types="vite/client" />
import "./allHeaders"
import { definePreview } from "@buildkitgg/storybook-config/preview"
import { useEffect } from "react"
import { configure, expect, spyOn } from "storybook/test"
import { theme } from "../src/ui"
import "../src/styles.css"
import { clearTroubles } from "../test/network"
import { startClock } from "./clock"
import { stayHere } from "./leaving"
import { api, connectServer } from "./network"
import { settled } from "./settled"

// A busy computer can take longer than the second that a story waits for something to show up.
configure({ asyncUtilTimeout: 15_000 })

export default definePreview({
  parameters: { layout: "padded", a11y: { test: "error" } },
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
    stayHere()
    await connectServer()
  },
  loaders: [() => startClock()],
  beforeEach: () => {
    spyOn(console, "error")
    return () => {
      api.reset()
      clearTroubles()
    }
  },
  // The accessibility check comes after this, so it sees all of a story and not a placeholder.
  afterEach: async () => {
    await settled()
    // React and Base UI log what's wrong with a component here, where nobody reads it.
    expect(console.error).not.toHaveBeenCalled()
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
