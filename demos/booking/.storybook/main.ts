import { defineMain } from "@buildkitgg/storybook-config/main"

export default defineMain({
  framework: { options: { builder: { viteConfigPath: ".storybook/vite.config.ts" } } },
  stories: ["../src/**/*.stories.tsx"],
  staticDirs: ["../public"]
})
