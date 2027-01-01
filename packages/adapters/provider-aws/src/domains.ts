import { createHash } from "node:crypto"
import { DescribeCertificateCommand, type ACMClient } from "@aws-sdk/client-acm"
import {
  CreateDistributionTenantCommand,
  DeleteDistributionTenantCommand,
  GetDistributionTenantByDomainCommand,
  GetDistributionTenantCommand,
  GetManagedCertificateDetailsCommand,
  UpdateDistributionTenantCommand,
  type CloudFrontClient,
  type DistributionTenant
} from "@aws-sdk/client-cloudfront"
import type { HostnameProvider, ProviderHostname } from "@better-apps/domains"

type Tenant = { DistributionTenant?: DistributionTenant | undefined; ETag?: string | undefined }
async function find(operation: Promise<Tenant>) {
  try {
    return await operation
  } catch (error) {
    if (
      error instanceof Error &&
      ["EntityNotFound", "NoSuchDistributionTenant", "EntityNotFoundException"].includes(error.name)
    ) {
      return null
    }
    throw error
  }
}

/** A tenant belongs to exactly one hostname and one of this deployment's connection groups. */
export function cloudFront(
  client: CloudFrontClient,
  acm: ACMClient,
  DistributionId: string,
  ConnectionGroupId: string,
  target: string
): HostnameProvider {
  const name = (hostname: string) =>
    "btap-" +
    createHash("sha256")
      .update(DistributionId + "/" + hostname)
      .digest("hex")
      .slice(0, 32)
  const read = (Identifier: string) => find(client.send(new GetDistributionTenantCommand({ Identifier })))
  function owned({ DistributionTenant: t, ETag }: Tenant) {
    const hostname = t?.Domains?.[0]?.Domain
    if (
      !t?.Id ||
      !hostname ||
      !ETag ||
      t.Domains?.length !== 1 ||
      t.DistributionId !== DistributionId ||
      t.ConnectionGroupId !== ConnectionGroupId ||
      t.Name !== name(hostname)
    ) {
      throw new Error("This CloudFront tenant is outside the deployment.")
    }
    return { id: t.Id, hostname, tenant: t, IfMatch: ETag }
  }
  async function describe(result: Tenant, retry = false): Promise<ProviderHostname> {
    const { id, hostname, tenant, IfMatch } = owned(result)
    const details = (await client.send(new GetManagedCertificateDetailsCommand({ Identifier: id })))
      .ManagedCertificateDetails
    const status = details?.CertificateStatus
    const arn = details?.CertificateArn
    const attached = !!arn && tenant.Customizations?.Certificate?.Arn === arn
    const failed = !!status && ["failed", "expired", "revoked", "validation-timed-out"].includes(status)
    const active =
      attached &&
      status === "issued" &&
      tenant.Enabled &&
      tenant.Status === "Deployed" &&
      tenant.Domains?.[0]?.Status === "active"
    const next = { Id: id, IfMatch, Enabled: true, DistributionId, ConnectionGroupId, Domains: [{ Domain: hostname }] }
    if (status === "issued" && arn && !attached) {
      const certificate = (await acm.send(new DescribeCertificateCommand({ CertificateArn: arn }))).Certificate
      if (certificate?.Status === "ISSUED" && certificate.SubjectAlternativeNames?.includes(hostname)) {
        await client.send(
          new UpdateDistributionTenantCommand({
            ...next,
            Customizations: { ...tenant.Customizations, Certificate: { Arn: arn } }
          })
        )
      }
    } else if (failed && retry) {
      await client.send(
        new UpdateDistributionTenantCommand({
          ...next,
          ManagedCertificateRequest: { ValidationTokenHost: "cloudfront", PrimaryDomainName: hostname }
        })
      )
    }
    if (active) {
      return { id, hostname, status: "active", certificate: "active", records: [], errors: [] }
    }
    if (failed && !retry) {
      return {
        id,
        hostname,
        status: "blocked",
        certificate: "failed",
        records: [],
        errors: ["CloudFront could not issue the certificate. Check the CNAME and try again."]
      }
    }
    return { id, hostname, status: "pending", certificate: "pending", records: [], errors: [] }
  }
  return {
    routing: (hostname) => [{ type: "CNAME", name: hostname, value: target, purpose: "routing" }],
    async create(hostname) {
      const existing = await find(client.send(new GetDistributionTenantByDomainCommand({ Domain: hostname })))
      if (existing) {
        return describe(existing)
      }
      return describe(
        await client.send(
          new CreateDistributionTenantCommand({
            DistributionId,
            ConnectionGroupId,
            Name: name(hostname),
            Tags: { Items: [{ Key: "BetterAppsDistribution", Value: DistributionId }] },
            Domains: [{ Domain: hostname }],
            Enabled: true,
            ManagedCertificateRequest: { ValidationTokenHost: "cloudfront", PrimaryDomainName: hostname }
          })
        )
      )
    },
    async get(id) {
      const tenant = await read(id)
      return tenant ? describe(tenant) : null
    },
    async refresh(id) {
      const tenant = await read(id)
      if (!tenant) {
        throw new Error("The CloudFront tenant is missing.")
      }
      return describe(tenant, true)
    },
    async remove(id) {
      const result = await read(id)
      if (!result) {
        return
      }
      const { tenant, IfMatch, hostname } = owned(result)
      if (tenant.Enabled) {
        await client.send(
          new UpdateDistributionTenantCommand({
            Id: id,
            IfMatch,
            Enabled: false,
            DistributionId,
            ConnectionGroupId,
            Domains: [{ Domain: hostname }],
            Customizations: tenant.Customizations
          })
        )
        throw new Error("CloudFront is disabling the hostname. Retry removal once it has deployed.")
      }
      await client.send(new DeleteDistributionTenantCommand({ Id: id, IfMatch }))
    }
  }
}
