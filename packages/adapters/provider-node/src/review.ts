import { copyFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { DeploymentPlan, DeploymentRequest, FeatureMigration } from "better-apps"
import { migrationNames, migrationPreview } from "better-apps/deployment"
import { migrationFiles, readFeatureMigrations } from "./migrations.js"

/** Both image builders compare the approved checksums with the SQL they package. */
export async function writeDeploymentReview(
  directory: string,
  { plan, migrations, featureMigrations = [] }: DeploymentRequest
) {
  const file = join(directory, "review.json")
  if (plan.database.mode === "managed") {
    if (!migrations && !featureMigrations.length) {
      throw new Error("Supply reviewed migrations for the managed database.")
    }
    await writeFile(join(directory, "features.json"), JSON.stringify(featureMigrations))
  } else if (migrations !== undefined || featureMigrations.length) {
    throw new Error("Omit --migrations and manage the external database schema separately.")
  }
  await writeFile(file, JSON.stringify(migrationPreview(plan, featureMigrations)))
  return file
}

export async function stagePostgresMigrations(
  plan: DeploymentPlan & { featureMigrations?: readonly Omit<FeatureMigration, "sql">[] },
  source: string,
  destination: string,
  migrations?: string
) {
  const features = await readFeatureMigrations(source)
  migrationNames(features)
  const { featureMigrations: reviewed, ...target } = plan
  if (!isDeepStrictEqual(migrationPreview(target, features).featureMigrations, reviewed)) {
    throw new Error("The feature migrations changed after review.")
  }
  if (!migrations && !features.length) {
    throw new Error("Supply reviewed migrations for the managed database.")
  }
  await writeFile(join(destination, "features.json"), JSON.stringify(features))
  if (migrations) {
    for (const file of await migrationFiles(migrations, features.length > 0)) {
      await copyFile(join(migrations, file), join(destination, file))
    }
  }
}
