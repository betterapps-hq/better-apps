import { storybookTest } from "@storybook/addon-vitest/vitest-plugin"
import { defineConfig, mergeConfig } from "vite-plus"
import { playwright } from "vite-plus/test/browser-playwright"
import viteConfig from "./vite.config"

// Pages show times where their reader is, so every computer reads them from the same place.
process.env.TZ = "Europe/London"

export default mergeConfig(
  viteConfig,
  defineConfig({
    plugins: [storybookTest({ configDir: ".storybook" })],
    test: {
      name: "stories",
      // Filling the studio with samples can take half a minute where every demo's stories run at the same time.
      testTimeout: 60_000,
      browser: {
        enabled: true,
        headless: true,
        // Dialogs and menus come and go at once, so no story clicks on one that's on its way out.
        provider: playwright({
          contextOptions: { timezoneId: "Europe/London", locale: "en-GB", reducedMotion: "reduce" }
        }),
        instances: [{ browser: "chromium" }]
      }
    }
  })
)
