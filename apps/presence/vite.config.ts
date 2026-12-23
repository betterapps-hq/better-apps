import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, lazyPlugins } from "vite-plus"
import { voidPlugin } from "void"

export default defineConfig({
  plugins: lazyPlugins(() => [
    voidPlugin(),
    tanstackStart({ router: { quoteStyle: "double", semicolons: false } }),
    react()
  ])
})
