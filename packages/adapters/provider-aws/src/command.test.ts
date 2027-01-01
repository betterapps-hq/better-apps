import { EventEmitter } from "node:events"
import { expect, it, vi } from "vite-plus/test"
import { awsCli, cloudFrontPrefix, docker } from "./command.js"

it("rejects a prefix list that AWS does not own", async () => {
  await expect(
    cloudFrontPrefix(async () => ({
      PrefixLists: [{ OwnerId: "other", AddressFamily: "IPv4", PrefixListId: "pl-123" }]
    }))
  ).rejects.toThrow("CloudFront origin prefix list")
})

type Reply = (error: Error | null, result?: { stdout: string }) => void
const run = vi.hoisted(() => vi.fn<(name: string, args: string[], options: object, done: Reply) => void>())
const start = vi.hoisted(() => vi.fn<(name: string, args: string[], options: object) => EventEmitter>())
vi.mock("node:child_process", () => ({ execFile: run, spawn: start }))

it("distinguishes a missing resource from a denied request and keeps raw CLI errors private", async () => {
  const aws = awsCli("eu-west-1")
  const failure = (stderr: string) =>
    run.mockImplementationOnce((_name, _args, _options, done) => done(Object.assign(new Error(), { stderr })))
  for (const [service, operation, error] of [
    ["cloudformation", "describe-stacks", "(ValidationError) stack does not exist"],
    ["ecr", "describe-repositories", "(RepositoryNotFoundException)"],
    ["s3api", "head-bucket", "(404)"]
  ]) {
    failure(error)
    expect(await aws([service, operation])).toBeNull()
  }
  failure("(AccessDenied) when calling HeadBucket: sensitive information")
  const result = await aws(["s3api", "head-bucket"]).catch((error: Error) => error.message)
  expect(result).toContain("AccessDenied")
  expect(result).not.toContain("sensitive information")
  run.mockImplementationOnce((_name, _args, _options, done) => done(null, { stdout: '{"Account":"account"}' }))
  expect(await aws(["sts", "get-caller-identity"])).toEqual({ Account: "account" })
  expect(run.mock.lastCall?.[1]).toContain("eu-west-1")
  run.mockImplementationOnce((_name, _args, _options, done) => done(null, { stdout: "password\n" }))
  expect(await aws(["ecr", "get-login-password"])).toBe("password")
})

it("reports the Docker operation when a push with a temporary config fails", async () => {
  const child = (code: number) => {
    const task = new EventEmitter()
    queueMicrotask(() => task.emit("close", code))
    return task
  }
  start.mockImplementationOnce(() => child(0)).mockImplementationOnce(() => child(1))
  await docker(["build", "."], "workspace")
  await expect(docker(["--config", "private", "push", "image"], "workspace")).rejects.toThrow("push failed")
})

it("lets the bounded CloudFormation waiter outlast a long VPC origin rollout", async () => {
  run.mockImplementationOnce((_name, _args, _options, done) => done(null, { stdout: "" }))
  await awsCli("us-east-2")(["cloudformation", "wait", "stack-create-complete", "--stack-name", "app"])
  expect(run.mock.lastCall?.[2]).toMatchObject({ timeout: 0 })
})
