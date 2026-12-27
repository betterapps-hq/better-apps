import { storybookTest } from "@storybook/addon-vitest/vitest-plugin"
import { defineConfig, mergeConfig } from "vite-plus"
import { playwright } from "vite-plus/test/browser-playwright"
import viteConfig from "./vite.config"

export default mergeConfig(
  viteConfig,
  defineConfig({
    plugins: [storybookTest({ configDir: ".storybook" })],
    test: {
      name: "stories",
      testTimeout: 30_000,
      browser: {
        enabled: true,
        headless: true,
        provider: playwright({
          contextOptions: {
            // Pages show times where their reader is, so every computer reads them from the same place.
            timezoneId: "Europe/London",
            locale: "en-US",
            permissions: ["clipboard-read", "clipboard-write"],
            // Dialogs and menus come and go at once, so no story presses one that's on its way out.
            reducedMotion: "reduce"
          }
        }),
        instances: [{ browser: "chromium" }]
      }
    }
  })
)
