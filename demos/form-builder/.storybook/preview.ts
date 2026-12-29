/// <reference types="vite/client" />
import { definePreview } from "@buildkitgg/storybook-config/preview"
import { configure, expect, spyOn } from "storybook/test"
import "./serverRequests"
import "../src/styles.css"
import { theme } from "../src/ui"
import { setClock, startClock } from "../test/clock"
import { forgetLastPage } from "../test/forgetLastPage"
import { addSamples, opening, startOver } from "../test/samples"
import { answerRequests, api } from "./network"
import { stayHere } from "./stayHere"

// A busy computer can take longer than the second that a story waits for something to show up.
configure({ asyncUtilTimeout: 15_000 })

export default definePreview({
  parameters: {
    layout: "padded",
    a11y: { test: "error" },
    viewport: {
      options: {
        phone: { name: "Phone", styles: { width: "390px", height: "844px" }, type: "mobile" },
        tablet: { name: "Tablet", styles: { width: "768px", height: "1024px" }, type: "tablet" },
        laptop: { name: "Small laptop", styles: { width: "1024px", height: "768px" }, type: "desktop" },
        computer: { name: "Computer", styles: { width: "1280px", height: "800px" }, type: "desktop" },
        wide: { name: "Wide computer", styles: { width: "1440px", height: "900px" }, type: "desktop" }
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
    theme.start()
    stayHere()
    await answerRequests()
    await addSamples()
  },
  loaders: [
    ({ globals }) => {
      // Before the page is drawn: Storybook finishes every color's transition one by one, which takes long on a long page.
      theme.setTheme(globals["theme"] === "dark" ? "dark" : "light")
      startOver()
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
  afterEach: () => expect(console.error).not.toHaveBeenCalled()
})
