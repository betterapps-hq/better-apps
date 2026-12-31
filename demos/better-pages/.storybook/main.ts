import { defineMain } from "@buildkitgg/storybook-config/main"
import { fonts } from "../src/shell/fonts.ts"

export default defineMain({
  framework: { options: { builder: { viteConfigPath: ".storybook/vite.config.ts" } } },
  stories: ["../src/**/*.stories.tsx"],
  staticDirs: ["../public"],
  previewHead: (head) => `${head}<link rel="stylesheet" href="${fonts}">`
})
