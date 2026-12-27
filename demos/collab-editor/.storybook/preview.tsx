/// <reference types="vite/client" />
import "./site"
import type { Preview } from "@storybook/react-vite"
import { useEffect } from "react"
import "../src/styles.css"
import { theme } from "../src/ui"
import { bringClock } from "../test/clock"
import { storyClock } from "./clock"
import { stayHere } from "./leaving"
import { api, connectSite } from "./network"

export default {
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
  beforeEach: () => () => api.reset(),
  decorators: [
    (Story, { globals }) => {
      const chosen: unknown = globals["theme"]
      useEffect(() => theme.start(), [])
      useEffect(() => theme.setTheme(chosen === "dark" ? "dark" : "light"), [chosen])
      return <Story />
    }
  ]
} satisfies Preview
