/// <reference types="vite/client" />
import type { Preview } from "@storybook/react-vite"
import { useEffect } from "react"
import "../src/styles.css"
import { theme } from "../src/ui"
import { setClock, startClock } from "../test/clock"
import { forgetLastPage } from "../test/forgetLastPage"
import { opening } from "../test/studio"
import { answerRequests, api } from "./network"
import { stayHere } from "./stayHere"

export default {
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
    await answerRequests()
  },
  loaders: [
    () => {
      setClock(opening)
      forgetLastPage()
    }
  ],
  beforeEach: () => () => {
    api.reset()
    startClock()
  },
  decorators: [
    (Story, { globals }) => {
      const chosen: unknown = globals["theme"]
      useEffect(() => theme.start(), [])
      useEffect(() => theme.setTheme(chosen === "dark" ? "dark" : "light"), [chosen])
      return <Story />
    }
  ]
} satisfies Preview
