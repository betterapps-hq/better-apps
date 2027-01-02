import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { defineConfig } from "vite-plus"
import base from "./internal/oxlint-config/base.ts"

interface LibraryManifest {
  name: string
  exports: Record<string, { import: string }>
  bin?: Record<string, string>
}

// Lint and format run once from the workspace root; packages keep their own Vitest configs.
export default defineConfig({
  defaultPackage: "./demos/better-invoices",
  pack: () => {
    // Keep the bundle entry points in sync with each library's public export map.
    const manifest = JSON.parse(readFileSync("package.json", "utf8")) as LibraryManifest
    const entry = Object.values(manifest.exports).map(({ import: file }) =>
      file.replace(/^\.\/dist\/(.+)\.js$/, "src/$1")
    )
    if (manifest.bin) {
      entry.push("src/bin")
    }
    // Vitest and the optional database drivers load these by filename.
    if (manifest.name === "@better-apps/testing") {
      entry.push("src/startServer", "src/server")
    }
    // Keep standalone helpers out of the shared chunk that initializes the recurrence engine.
    if (manifest.name === "@better-apps/scheduling") {
      entry.push("src/limits", "src/subjectTypes", "src/hoursOn", "src/groupByDay")
    }
    return {
      entry,
      target: "es2022",
      fixedExtension: false,
      deps: { neverBundle: true },
      // Use the workspace compiler, including when Vite+ resolves a different TypeScript peer.
      dts: {
        sourcemap: false,
        tsgo: { moduleUrl: pathToFileURL(createRequire(import.meta.url).resolve("typescript")).href }
      }
    }
  },
  // Vite+ 1.4.0 can save a build on Windows without the files it read, then replay it after they change. The packages
  // then keep their old build and the tests run against it. Building them all takes a few seconds, so nothing is cached.
  run: { cache: false },
  fmt: {
    printWidth: 120,
    semi: false,
    trailingComma: "none",
    proseWrap: "always",
    sortImports: { enabled: true, newlinesBetween: false, sortSpecifiers: true },
    sortPackageJson: false,
    ignorePatterns: [
      // Generated from Playbook or installed by the skills CLI.
      "best-practices/**",
      ".agents/skills/**",
      ".claude/skills/**",
      "AGENTS.md",
      "CLAUDE.md",
      ".github/copilot-instructions.md",
      "**/dist/**",
      // Written by Void when it builds or deploys.
      "**/void.lock.json",
      "**/coverage/**",
      "**/node_modules/**",
      "pnpm-lock.yaml",
      "api-reports/*.api.md",
      "api-reports/*.openapi.json",
      "**/src/vendor/**",
      "**/routeTree.gen.ts",
      "**/.astro/**"
    ]
  },
  lint: {
    extends: [base],
    ignorePatterns: [
      ".agents/skills/**",
      ".claude/skills/**",
      "**/src/vendor/**",
      "**/routeTree.gen.ts",
      "**/.astro/**",
      "demos/better-invoices/src/db/better-apps-schema.ts"
    ],
    options: { typeAware: true, typeCheck: true },
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      // Type-aware rules the code doesn't pass yet; turning one on means fixing its errors first.
      "typescript/unbound-method": "off",
      "typescript/no-floating-promises": "off",
      "typescript/no-base-to-string": "off",
      "typescript/no-useless-default-assignment": "off",
      "typescript/restrict-template-expressions": "off",
      "typescript/require-array-sort-compare": "off",
      "typescript/no-misused-spread": "off",
      "typescript/await-thenable": "off"
    }
  },
  staged: {
    // Lint-ignored files such as the generated schema can be the only staged scripts.
    "*.{ts,tsx,js,jsx,mjs,cjs}": "vp lint --fix --no-error-on-unmatched-pattern",
    "*.{ts,tsx,js,jsx,mjs,cjs,json,jsonc,md,yml,yaml}": "vp fmt --no-error-on-unmatched-pattern"
  }
})
