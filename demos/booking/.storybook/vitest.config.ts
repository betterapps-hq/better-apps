import { storybookTest } from "@storybook/addon-vitest/vitest-plugin"
import { defineConfig } from "vite-plus"
import { playwright } from "vite-plus/test/browser-playwright"

// Pages show times where their reader is, so every computer reads them from the same place.
process.env.TZ = "Europe/London"

export default defineConfig({
  plugins: [storybookTest({ configDir: ".storybook" })],
  test: {
    name: "stories",
    testTimeout: 30_000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({ contextOptions: { timezoneId: "Europe/London", locale: "en-GB" } }),
      instances: [{ browser: "chromium" }]
    }
  }
})
