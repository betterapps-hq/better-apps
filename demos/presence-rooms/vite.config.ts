import { defineConfig, lazyPlugins } from "vite-plus"
import { voidPlugin } from "void"

export default defineConfig({ plugins: lazyPlugins(() => [voidPlugin()]) })
