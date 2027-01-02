import { ACMClient } from "@aws-sdk/client-acm"
import { CloudFrontClient } from "@aws-sdk/client-cloudfront"
import { S3Client } from "@aws-sdk/client-s3"
import { roomOptions, nodeDns, required } from "@better-apps/provider-node"
import type { DeploymentProvider } from "better-apps"
import { databases } from "./databases.js"
import { deployment } from "./deploy.js"
import { cloudFront } from "./domains.js"
import { planAws, type AwsOptions } from "./plan.js"
import { s3Storage } from "./storage.js"

export type { AwsOptions } from "./plan.js"

/** Select AWS services from the enabled features. Credentials are unnecessary for offline plans. */
export function aws(options: AwsOptions): DeploymentProvider {
  const { region } = options
  return {
    name: "AWS",
    databases,
    ...deployment(options),
    plan: (target) => planAws(options, target),
    binding(key) {
      switch (key) {
        case "storage":
          return s3Storage(new S3Client({ region, followRegionRedirects: true }), required("BETTER_APPS_BUCKET"))
        case "webhookKey":
          return required("BETTER_APPS_WEBHOOK_KEY")
        case "dns":
          return nodeDns
        case "hostnames":
          return cloudFront(
            new CloudFrontClient({ region: "us-east-1" }),
            new ACMClient({ region: "us-east-1" }),
            required("BETTER_APPS_DISTRIBUTION"),
            required("BETTER_APPS_CONNECTION_GROUP"),
            required("BETTER_APPS_TARGET")
          )
        case "rooms":
          return roomOptions
      }
    }
  }
}
