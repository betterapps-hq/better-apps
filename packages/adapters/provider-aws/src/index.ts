import type { DeploymentProvider } from "better-apps"
import { databases, offline } from "./databases.js"
import { planAws, type AwsOptions } from "./plan.js"

export type { AwsOptions } from "./plan.js"

/** Preview the AWS resources needed by the enabled features, without loading credentials. */
export function aws(options: AwsOptions): DeploymentProvider {
  return {
    name: "AWS",
    databases,
    plan: (target) => planAws(options, target),
    binding: offline
  }
}
