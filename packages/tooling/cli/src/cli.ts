import { existsSync, statSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { getFeatureTables, type BetterAppsOptions } from "better-apps"
import { migrationPreview } from "better-apps/deployment"
import { deploymentOf, displayPlan } from "./deploy"
import { featureMigrations } from "./featureMigrations"
import { generateSchema } from "./generate"
import { prismaHeader } from "./prisma"

const usage = `Usage: better-apps generate [options]
       better-apps check [options]
       better-apps deploy --plan [--live] [--env <name>] [--config <path>] [--json]
       better-apps deploy [--env <name>] [--config <path>] [--migrations <path>] [--yes]

Use better-apps check --config <path> to verify the live schema without writing files.
Generate writes the database schema for the features in your Better Apps config.

Options:
  -c, --config <path>  The config file to load. The default is better-apps.config.ts.
  -o, --output <path>  The schema file to write. The default depends on the adapter.
      --plan           Preview deployment resources offline.
      --live           Also check resource ownership with the provider. Read only.
      --env <name>     Target environment. Defaults to development.
      --json           Print the plan as JSON.
      --migrations     Optional app SQL directory. Feature migrations run automatically.
      --yes            Apply the live plan without an interactive prompt.
  -h, --help           Show this help.
`

/** Where the command runs and how it reports back. */
export interface CliContext {
  cwd: string
  stdout: (text: string) => void
  stderr: (text: string) => void
  confirm?: (question: string) => Promise<boolean>
}

function isOptions(value: unknown): value is BetterAppsOptions {
  return (
    typeof value === "object" &&
    value !== null &&
    "database" in value &&
    typeof value.database === "function" &&
    "features" in value &&
    Array.isArray(value.features)
  )
}

// Compares files rather than paths, so a different letter case or a link to the same file still matches. File ids are
// read as bigints, since 64-bit ids such as NTFS's lose precision as numbers.
function isSameFile(first: string, second: string): boolean {
  if (first === second) {
    return true
  }
  if (!existsSync(first) || !existsSync(second)) {
    return false
  }
  const [a, b] = [statSync(first, { bigint: true }), statSync(second, { bigint: true })]
  return a.dev === b.dev && a.ino === b.ino
}

async function loadConfig(path: string, cwd: string) {
  const name = relative(cwd, path)
  if (!existsSync(path)) {
    throw new Error(`Can't find ${name}. Create it, or pass its path with --config.`)
  }
  const module: { default?: unknown; app?: unknown } = await import(pathToFileURL(path).href)
  const deployment = deploymentOf(module.app) ?? deploymentOf(module.default)
  const config = deployment?.config ?? module.default
  if (!isOptions(config)) {
    throw new Error(`${name} must have a default export with a database adapter and a list of features.`)
  }
  return { config, deployment }
}

/** Runs the `better-apps` command and returns its exit code. */
export async function run(args: readonly string[], context: CliContext): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        config: { type: "string", short: "c", default: "better-apps.config.ts" },
        output: { type: "string", short: "o" },
        plan: { type: "boolean" },
        live: { type: "boolean" },
        yes: { type: "boolean" },
        migrations: { type: "string" },
        env: { type: "string" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h", default: false }
      }
    })
  } catch (error) {
    context.stderr(`${(error as Error).message}\n\n${usage}`)
    return 1
  }
  const { values, positionals } = parsed
  if (values.help) {
    context.stdout(usage)
    return 0
  }
  const deploy = positionals[0] === "deploy"
  if (
    positionals.length !== 1 ||
    (!deploy &&
      (values.plan ||
        values.live ||
        values.yes ||
        values.migrations !== undefined ||
        values.env !== undefined ||
        values.json ||
        (positionals[0] !== "generate" && positionals[0] !== "check")))
  ) {
    context.stderr(usage)
    return 1
  }
  try {
    if (deploy && values.plan && (values.yes || values.migrations !== undefined)) {
      throw new Error("Omit --yes and --migrations when using --plan.")
    }
    if (deploy && !values.plan && (values.live || values.json)) {
      throw new Error("Use --plan with --live or --json to preview a deployment.")
    }
    if (deploy && !values.plan && !values.yes && !context.confirm) {
      throw new Error("Preview with --plan --live. Pass --yes to deploy without a terminal.")
    }
    if (deploy && values.output !== undefined) {
      throw new Error("Omit --output. Use --json to print the plan as JSON.")
    }
    const configPath = resolve(context.cwd, values.config)
    const output = values.output && resolve(context.cwd, values.output)
    const checkPath = (file: string) => {
      if (isSameFile(file, configPath)) {
        throw new Error(
          `Can't write the schema to ${relative(context.cwd, file)}, which is the config file. Pass another path with --output.`
        )
      }
    }
    if (output) {
      checkPath(output)
    }
    const { config, deployment } = await loadConfig(configPath, context.cwd)
    if (deploy) {
      if (!deployment) {
        throw new Error("Export a createBetterApps app with a name and provider to preview a deployment.")
      }
      const environment = values.env ?? "development"
      if (!values.plan && !deployment.apply) {
        throw new Error("This provider only supports --plan.")
      }
      const plan = values.live || !values.plan ? await deployment.inspect(environment) : deployment.plan(environment)
      const migrations = featureMigrations(plan, config.features)
      const preview = migrationPreview(plan, migrations)
      context.stdout(
        values.json ? JSON.stringify(preview, null, 2) + "\n" : displayPlan(plan, !!values.plan, migrations)
      )
      if (plan.resources.some((resource) => resource.action === "blocked")) {
        return 1
      }
      if (values.plan) {
        return 0
      }
      if (plan.database.mode === "external" && values.migrations !== undefined) {
        throw new Error("Omit --migrations and manage the external database schema separately.")
      }
      if (!plan.account || !plan.resources.length || plan.resources.some((resource) => !resource.action)) {
        throw new Error("The live plan is incomplete. Check your provider configuration.")
      }
      if (
        !values.yes &&
        !(await context.confirm?.(
          `Deploy ${plan.project} to ${environment} in ${plan.account}? This can incur charges. [y/N] `
        ))
      ) {
        context.stdout("Deployment cancelled.\n")
        return 1
      }
      const directory =
        values.migrations === undefined
          ? resolve(dirname(configPath), "migrations")
          : resolve(context.cwd, values.migrations)
      await deployment.apply!({
        plan,
        configPath,
        ...(plan.database.mode === "managed"
          ? {
              featureMigrations: migrations,
              ...(values.migrations !== undefined || existsSync(directory) ? { migrations: directory } : {})
            }
          : {}),
        cliPath: fileURLToPath(new URL("../bin.js", import.meta.url))
      })
      return 0
    }
    if (positionals[0] === "check") {
      if (values.output !== undefined) {
        throw new Error("The check command does not write a file. Omit --output.")
      }
      const db = config.database({ schema: getFeatureTables(config.features) })
      if (!db.verifySchema) {
        throw new Error("This adapter cannot check a live database schema.")
      }
      const issues = await db.verifySchema()
      if (issues.length) {
        context.stderr(issues.join("\n") + "\n")
        return 1
      }
      context.stdout("The database schema passed verification.\n")
      return 0
    }
    const { code, fileName, schemaProblems } = await generateSchema({ ...config, file: output })
    const file = resolve(context.cwd, fileName)
    if (!output) {
      checkPath(file)
    }
    if (code?.startsWith(prismaHeader) && existsSync(file)) {
      const current = await readFile(file, "utf8")
      if (current.trim() && !current.startsWith(prismaHeader)) {
        throw new Error(
          `Can't replace ${relative(context.cwd, file)} with generated Prisma models. Pass a separate file with --output.`
        )
      }
    }
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, code ?? "")
    for (const problem of schemaProblems ?? []) {
      context.stderr(problem + "\n")
    }
    context.stdout(`Wrote the schema to ${relative(context.cwd, file)}.\n`)
    return 0
  } catch (error) {
    context.stderr(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}
