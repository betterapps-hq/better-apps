import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vite-plus/test"
import { accountId, queueUrl } from "../test/amazon.js"
import { describeRole } from "./client.js"

const templateUrl = "https://acme-public.s3.eu-west-1.amazonaws.com/role-template.json"
const setup = { accountId, externalId: "org:acme", templateUrl }
const queueArn = "arn:aws:sqs:eu-west-1:111122223333:paid-invoices"

type Statement = { Effect: string; Action: string; Resource: unknown; Condition?: unknown; Principal?: unknown }
type Policy = { Version: string; Statement: Statement[] }
type Template = {
  Parameters: Record<string, { AllowedPattern?: string }>
  Resources: {
    Role: { Properties: { AssumeRolePolicyDocument: Policy; Policies: { PolicyDocument: Policy }[] } }
  }
  Outputs: Record<string, unknown>
}

const readTemplate = async () =>
  JSON.parse(await readFile(new URL("../role-template.json", import.meta.url), "utf8")) as Template

describe("the role for a queue", () => {
  it("can only send to that queue", () => {
    const role = describeRole(` ${queueUrl}\n`, setup)
    expect(JSON.parse(role!.permissionPolicy)).toEqual({
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Action: "sqs:SendMessage", Resource: queueArn }]
    })
  })

  it("is filled in at Amazon, in the queue's region", () => {
    const url = new URL(describeRole(queueUrl, setup)!.createUrl!)
    expect(url.origin + url.pathname + url.search).toBe(
      "https://eu-west-1.console.aws.amazon.com/cloudformation/home?region=eu-west-1"
    )
    const [page, query] = url.hash.split("?")
    expect(page).toBe("#/stacks/create/review")
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      templateURL: templateUrl,
      stackName: "webhooks-paid-invoices",
      param_QueueArn: queueArn,
      param_AccountId: accountId,
      param_ExternalId: "org:acme"
    })
  })

  it("has a name that Amazon takes, whatever the queue's is", () => {
    const url = describeRole(queueUrl.replace("paid-invoices", "Paid_invoices_"), setup)!.createUrl!
    expect(new URLSearchParams(url.split("?")[2]).get("stackName")).toBe("webhooks-Paid-invoices-")
  })

  it("has no link without a template", () => {
    expect(describeRole(queueUrl, { ...setup, templateUrl: null })).toMatchObject({ createUrl: null })
  })

  it.each(["", "paid-invoices", queueUrl.slice(0, -14), `${queueUrl}.fifo`])("isn't there yet for %j", (url) => {
    expect(describeRole(url, setup)).toBeNull()
  })
})

describe("the template", () => {
  it("makes the same role, which only this app can use, for this customer", async () => {
    const { Resources, Outputs } = await readTemplate()
    const { AssumeRolePolicyDocument: trust, Policies: policies } = Resources.Role.Properties
    const byHand = JSON.parse(describeRole(queueUrl, setup)!.permissionPolicy) as Policy
    expect(policies).toHaveLength(1)
    expect(policies[0]!.PolicyDocument).toEqual({
      ...byHand,
      Statement: [{ ...byHand.Statement[0]!, Resource: { Ref: "QueueArn" } }]
    })
    expect(trust.Statement).toEqual([
      {
        Effect: "Allow",
        Principal: { AWS: { "Fn::Sub": "arn:aws:iam::${AccountId}:root" } },
        Action: "sts:AssumeRole",
        Condition: { StringEquals: { "sts:ExternalId": { Ref: "ExternalId" } } }
      }
    ])
    expect(Object.keys(Outputs)).toEqual(["RoleArn"])
  })

  it("takes exactly what the link fills in", async () => {
    const { Parameters } = await readTemplate()
    const query = new URLSearchParams(describeRole(queueUrl, setup)!.createUrl!.split("?")[2])
    const filledIn = [...query].filter(([name]) => name.startsWith("param_"))
    expect(filledIn.map(([name]) => name.replace("param_", ""))).toEqual(Object.keys(Parameters))
    for (const [name, value] of filledIn) {
      expect(value).toMatch(new RegExp(`^(?:${Parameters[name.replace("param_", "")]!.AllowedPattern ?? ".*"})$`))
    }
  })
})
