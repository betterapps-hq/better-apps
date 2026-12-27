import { defineMain } from "@storybook/react-vite/node"
import { fonts } from "../src/shell/fonts.ts"

export default defineMain({
  framework: {
    name: "@storybook/react-vite",
    options: { builder: { viteConfigPath: ".storybook/vite.config.ts" } }
  },
  stories: ["../src/**/*.stories.tsx"],
  addons: ["@storybook/addon-a11y", "@storybook/addon-vitest"],
  staticDirs: ["../public"],
  previewHead: (head) => `${head}<link rel="stylesheet" href="${fonts}">`,
  core: { disableTelemetry: true }
})
