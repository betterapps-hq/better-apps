import { copyFile, cp, lstat, mkdir, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { build, createBuilder } from "vite-plus"
import { migrationFiles } from "../dist/migrations.js"

// Build a fresh, allowlisted Docker context. Never send the checkout, environment or developer credentials to a builder.
const [, , config, migrations, output, web] = process.argv
if (!config || !migrations || !output) {
  throw new Error("Pass an app config, a directory of reviewed SQL migrations and a new output directory.")
}
const directory = resolve(output)
const sql = await migrationFiles(migrations)
await mkdir(directory)
await mkdir(join(directory, "migrations"))
for (const file of sql) {
  await copyFile(join(migrations, file), join(directory, "migrations", file))
}
await copyFile(new URL("./Dockerfile", import.meta.url), join(directory, "Dockerfile"))
if (web === "tanstack-start") {
  const root = dirname(resolve(config))
  const original = process.cwd()
  try {
    process.chdir(root)
    const builder = await createBuilder({ root, mode: "azure", envDir: false })
    await builder.buildApp()
  } finally {
    process.chdir(original)
  }
  for (const name of ["server", "client"]) {
    await cp(join(root, "dist", name), join(directory, "bundle", name), {
      recursive: true,
      async filter(source) {
        const entry = await lstat(source)
        if (!entry.isFile() && !entry.isDirectory()) {
          throw new Error("The site build must contain only regular files and directories.")
        }
        return !basename(source).startsWith(".") && !source.endsWith(".map")
      }
    })
  }
  await writeFile(join(directory, "bundle", "package.json"), '{"type":"module"}')
}
const input = join(directory, "entry.mjs")
const runtime = fileURLToPath(new URL("../dist/runtime.js", import.meta.url))
const entry = web === "tanstack-start" ? fileURLToPath(new URL("./site.mjs", import.meta.url)) : resolve(config)
const specifier = (file) => JSON.stringify(file.replaceAll("\\", "/"))
await writeFile(
  input,
  `import {runAzure, migrateAzure} from ${specifier(runtime)}
if (process.argv[2] === "migrate") {
  await migrateAzure()
} else {
  const config = await import(${specifier(entry)})
  await runAzure(${web === "tanstack-start" ? "await config.site()" : 'Reflect.get(config,"app") ?? Reflect.get(config,"default")'})
}
`
)
await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: input,
    target: "node26",
    outDir: join(directory, "bundle"),
    emptyOutDir: false,
    rolldownOptions: {
      output: {
        entryFileNames: "start.mjs",
        banner: "import {createRequire as __load} from 'node:module'; const require = __load(import.meta.url);"
      }
    }
  }
})
await writeFile(join(directory, ".dockerignore"), "*\n!Dockerfile\n!bundle/\n!migrations/\n")
