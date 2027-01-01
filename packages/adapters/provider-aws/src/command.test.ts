import { EventEmitter } from "node:events"
import { Writable } from "node:stream"
import { expect, it, vi } from "vite-plus/test"
import { awsCli, docker } from "./command.js"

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

it("passes the registry login over stdin and checks the Docker exit status", async () => {
  let input = ""
  const child = (code: number) => {
    const task = Object.assign(new EventEmitter(), {
      stdin: new Writable({
        write(chunk, _encoding, done) {
          input += chunk.toString()
          done()
        }
      })
    })
    queueMicrotask(() => task.emit("close", code))
    return task
  }
  start.mockImplementationOnce(() => child(0)).mockImplementationOnce(() => child(1))
  await docker(["login", "--password-stdin"], "workspace", "sensitive")
  expect(input).toBe("sensitive")
  expect(start.mock.calls[0][1]).not.toContain("sensitive")
  await expect(docker(["push", "image"], "workspace")).rejects.toThrow("push failed")
})
