import { defineMain } from "@buildkitgg/storybook-config/main"

export default defineMain({
  stories: ["../src/**/*.stories.tsx"],
  staticDirs: ["../public"],
  framework: { options: { builder: { viteConfigPath: ".storybook/vite.config.ts" } } }
})
