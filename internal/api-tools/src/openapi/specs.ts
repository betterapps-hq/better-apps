// Writes the OpenAPI spec of every feature next to the API reports, or checks that the ones there are up to date.
import { existsSync, globSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { BetterAppsError } from "better-apps"
import { API, type Checker, type Type } from "typescript/sync"
import { createDocument } from "./document.ts"
import { features, waiting, withoutCalls } from "./features.ts"
import { optionsOf } from "./typeReader.ts"

const suffix = ".openapi.json"

interface FeatureEntry {
  feature: Parameters<typeof createDocument>[0]["feature"]
  error: new (code: never) => BetterAppsError
}

/** Opens a module, and gives the type of one of its exports. */
export function readExport(api: API, tsconfig: string, file: string, name: string): { type: Type; checker: Checker } {
  const project = api.createSnapshot({ openProjects: [tsconfig] }).getConfiguredProject(tsconfig)
  const source = project?.program.getSourceFile(file)
  const module = source && project?.checker.getSymbolAtLocation(source)
  const symbol = module && project?.checker.getExportsOfModule(module).find((found) => found.name === name)
  if (!project || !symbol) {
    throw new Error(`${file} has no export named ${name}.`)
  }
  return { type: project.checker.getTypeOfSymbol(symbol), checker: project.checker }
}

/** The type of a property, for one that's always there. */
export function propertyOf(type: Type | undefined, name: string, checker: Checker): Type {
  const symbol = type?.getProperty(name)
  if (!symbol) {
    throw new Error(`There is no ${name} in ${type ? checker.typeToString(type) : "nothing"}.`)
  }
  return checker.getTypeOfSymbol(symbol)
}

/** The status of each code an error class can have, from the codes in its type. */
export function statusesOf(type: Type, error: FeatureEntry["error"], checker: Checker): Map<string, number> {
  const instance = type.getConstructSignatures()[0]?.getReturnType()
  const codes = optionsOf(propertyOf(instance, "code", checker)).flatMap((option) =>
    option.isStringLiteralType() ? [option.value] : []
  )
  return new Map(codes.map((code) => [code, new error(code as never).status]))
}

/** Writes or checks the specs, and returns what's wrong with them. */
export function writeSpecs({ root, folder, isUpdate }: { root: string; folder: string; isUpdate: boolean }): string[] {
  const problems: string[] = []
  const packages = globSync("packages/features/*/package.json", { cwd: root })
    .sort()
    .map((path) => JSON.parse(readFileSync(resolve(root, path), "utf8")) as { name: string; description: string })
  for (const { name } of packages) {
    if (!Object.hasOwn(features, name) && !waiting.includes(name) && !withoutCalls.includes(name)) {
      problems.push(`${name} has no OpenAPI spec. Add it to internal/api-tools/src/openapi/features.ts.`)
    }
  }
  const file = fileURLToPath(new URL("./features.ts", import.meta.url))
  const tsconfig = fileURLToPath(new URL("../../tsconfig.json", import.meta.url))
  using api = new API()
  const { type, checker } = readExport(api, tsconfig, file, "features")
  const expected = new Set<string>()
  for (const [name, { feature, error }] of Object.entries<FeatureEntry>(features)) {
    const slug = name.replace("@better-apps/", "")
    const path = `better-apps-${slug}${suffix}`
    expected.add(path)
    process.stdout.write(`OpenAPI ${name}\n`)
    const entry = propertyOf(type, name, checker)
    const { document, problems: found } = createDocument({
      title: slug.charAt(0).toUpperCase() + slug.slice(1).replaceAll("-", " "),
      description: packages.find((one) => one.name === name)?.description ?? "",
      feature,
      type: propertyOf(entry, "feature", checker),
      statuses: statusesOf(propertyOf(entry, "error", checker), error, checker),
      checker
    })
    problems.push(...found)
    const text = `${JSON.stringify(document, null, 2)}\n`
    if (isUpdate) {
      writeFileSync(resolve(folder, path), text)
    } else if (!existsSync(resolve(folder, path)) || readFileSync(resolve(folder, path), "utf8") !== text) {
      problems.push(`api-reports/${path} is out of date.`)
    }
  }
  for (const path of readdirSync(folder).filter((found) => found.endsWith(suffix) && !expected.has(found))) {
    problems.push(`Remove the obsolete spec after reviewing its deletion: api-reports/${path}`)
  }
  return problems
}
