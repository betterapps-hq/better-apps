/// <reference types="vite/client" />
import type { Preview } from "@storybook/react-vite"
import { useEffect } from "react"
import { configure, expect, spyOn } from "storybook/test"
import { MINIMAL_VIEWPORTS } from "storybook/viewport"
import "../src/styles.css"
import { theme } from "../src/ui"
import { setClock, startClock } from "../test/clock"
import { forgetLastPage } from "../test/forgetLastPage"
import { opening } from "../test/studio"
import { answerRequests, api } from "./network"
import { stayHere } from "./stayHere"

// A busy computer can take longer than the second that a story waits for something to show up.
configure({ asyncUtilTimeout: 15_000 })

export default {
  parameters: {
    layout: "padded",
    viewport: {
      options: {
        ...MINIMAL_VIEWPORTS,
        // Its pages have the sidebar beside them, and little room next to it.
        smallLaptop: { name: "Small laptop", styles: { width: "1024px", height: "768px" }, type: "desktop" }
      }
    },
    a11y: {
      test: "error",
      config: {
        rules: [
          {
            // A calendar's "14" is read out as "Thursday, January 14th", and a weekday's "Tu" as "Tuesday".
            id: "label-content-name-mismatch",
            selector: ":not([data-day], [data-slot='toggle-group-item'])"
          }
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
    stayHere()
    await answerRequests()
  },
  loaders: [
    () => {
      setClock(opening)
      forgetLastPage()
    }
  ],
  beforeEach: () => {
    spyOn(console, "error")
    return () => {
      api.reset()
      startClock()
    }
  },
  // React and Base UI log what's wrong with a component here, where nobody reads it.
  afterEach: () => expect(console.error).not.toHaveBeenCalled(),
  decorators: [
    (Story, { globals }) => {
      const chosen: unknown = globals["theme"]
      useEffect(() => theme.start(), [])
      useEffect(() => theme.setTheme(chosen === "dark" ? "dark" : "light"), [chosen])
      return <Story />
    }
  ]
} satisfies Preview
