import { copyFile, cp, lstat, mkdir, readFile, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { build, createBuilder } from "vite-plus"
import { postgres } from "../dist/databases.js"

// Build a fresh, allowlisted Docker context. Never send the checkout, environment or developer credentials to a builder.
const [, , config, review, output, migrations] = process.argv
if (!config || !review || !output) {
  throw new Error("Pass an app config, a reviewed deployment plan and a new output directory.")
}
const { database, resources, provider, features } = JSON.parse(await readFile(review, "utf8"))
const engine = database.mode === "managed" ? postgres : undefined
if (engine && (database.engine !== "postgres" || !Object.hasOwn(engine.adapters, database.adapter))) {
  throw new Error("Choose a supported PostgreSQL adapter and review the deployment again.")
}
const web = resources.some((resource) => resource.key === "authKey")
const collaboration = features.includes("collaboration")
if (collaboration && (!web || !engine)) {
  throw new Error("Collaboration needs a site and managed PostgreSQL.")
}
const directory = resolve(output)
await mkdir(directory)
await mkdir(join(directory, "migrations"))
if (engine) {
  for (const file of await engine.migrationFiles(migrations)) {
    await copyFile(join(migrations, file), join(directory, "migrations", file))
  }
}
const base = await readFile(new URL("./Dockerfile", import.meta.url), "utf8")
let image = base
if (collaboration) {
  const server = fileURLToPath(new URL("../../../../servers/collaboration/", import.meta.url))
  const path = join(directory, "collaboration")
  await mkdir(path)
  for (const name of ["Cargo.toml", "Cargo.lock"]) {
    await copyFile(join(server, name), join(path, name))
  }
  await cp(join(server, "src"), join(path, "src"), {
    recursive: true,
    filter: async (file) => {
      const stat = await lstat(file)
      return stat.isDirectory() || (stat.isFile() && /\.(rs|sql)$/.test(file))
    }
  })
  image =
    (await readFile(join(server, "Dockerfile"), "utf8")) +
    base.replace("WORKDIR /app", "WORKDIR /app\nCOPY --from=rooms /rooms /app/rooms")
}
await writeFile(join(directory, "Dockerfile"), image)
if (web) {
  const root = dirname(resolve(config))
  const original = process.cwd()
  try {
    process.chdir(root)
    const builder = await createBuilder({ root, mode: provider.toLowerCase(), envDir: false })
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
const entry = web ? fileURLToPath(new URL("./site.mjs", import.meta.url)) : resolve(config)
const specifier = (file) => JSON.stringify(file.replaceAll("\\", "/"))
await writeFile(
  input,
  `import {runNode, migratePostgres} from ${specifier(runtime)}
if (process.argv[2] === "migrate") {
  await migratePostgres(${JSON.stringify(database)})
} else {
  const config = await import(${specifier(entry)})
  await runNode(${web ? "await config.site()" : 'Reflect.get(config,"app") ?? Reflect.get(config,"default")'})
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
if (provider === "AWS" && engine) {
  const response = await fetch("https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem", {
    redirect: "error",
    signal: AbortSignal.timeout(30000)
  })
  if (!response.ok) {
    throw new Error("Could not download the RDS trust bundle.")
  }
  const pem = await response.text()
  if (!pem.includes("-----BEGIN CERTIFICATE-----")) {
    throw new Error("Expected the RDS trust bundle in PEM format.")
  }
  await writeFile(join(directory, "bundle", "rds.pem"), pem)
}
await writeFile(join(directory, ".dockerignore"), "*\n!Dockerfile\n!bundle/\n!migrations/\n!collaboration/\n")
