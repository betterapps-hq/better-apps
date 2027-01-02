import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DeploymentRequest } from "better-apps"
import { it, expect } from "vite-plus/test"
import { stagePostgresMigrations, writeDeploymentReview } from "./review.js"

const request: DeploymentRequest = {
  cliPath: "cli.js",
  configPath: "app.ts",
  plan: {
    project: "test",
    environment: "test",
    provider: "Azure",
    region: "test",
    requirements: {},
    resources: [],
    features: ["notes"],
    database: { mode: "managed", engine: "postgres", adapter: "kysely" }
  }
}
function feature(sql: string) {
  return { feature: "notes", version: 1, sql, checksum: createHash("sha256").update(sql).digest("hex") }
}

it("compares the manifest to the reviewed hashes before packaging PostgreSQL migrations", async () => {
  const dir = await mkdtemp(join(tmpdir(), "btap-review-"))
  const target = join(dir, "image")
  const features = [feature("CREATE TABLE notes(id text)")]
  try {
    await mkdir(target)
    const review = await writeDeploymentReview(dir, { ...request, featureMigrations: features })
    const plan = JSON.parse(await readFile(review, "utf8"))
    expect(plan.featureMigrations[0]).not.toHaveProperty("sql")
    const manifest = join(dir, "features.json")
    await writeFile(manifest, JSON.stringify([feature("SELECT 1")]))
    await expect(stagePostgresMigrations(plan, dir, target)).rejects.toThrow("changed after review")
    await writeFile(manifest, "[]")
    await expect(stagePostgresMigrations(plan, dir, target)).rejects.toThrow("changed after review")
    expect(await readdir(target)).toEqual([])
    await writeFile(manifest, JSON.stringify(features))
    await stagePostgresMigrations(plan, dir, target)
    expect(JSON.parse(await readFile(join(target, "features.json"), "utf8"))).toEqual(features)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it("includes only numbered SQL from the app directory and rejects migration inputs for external databases", async () => {
  const dir = await mkdtemp(join(tmpdir(), "btap-review-"))
  const target = join(dir, "image")
  try {
    await mkdir(target)
    await expect(
      writeDeploymentReview(dir, {
        ...request,
        plan: { ...request.plan, database: { mode: "external" } },
        featureMigrations: [feature("SELECT 1")]
      })
    ).rejects.toThrow("external database")
    await expect(writeDeploymentReview(dir, request)).rejects.toThrow("reviewed migrations")
    const file = await writeDeploymentReview(dir, { ...request, migrations: dir })
    await writeFile(join(dir, "001_app.sql"), "SELECT 1")
    await writeFile(join(dir, "credentials.txt"), "private")
    const plan = JSON.parse(await readFile(file, "utf8"))
    await stagePostgresMigrations(plan, dir, target, dir)
    expect((await readdir(target)).sort()).toEqual(["001_app.sql", "features.json"])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
