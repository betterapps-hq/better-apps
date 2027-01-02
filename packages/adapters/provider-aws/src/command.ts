import { execFile, spawn } from "node:child_process"
import { promisify } from "node:util"

const run = promisify(execFile)
export type AwsCommand = (args: string[], directory?: string) => Promise<unknown>

/** The AWS-managed origin-facing IPv4 list has a different ID in each region. */
export async function cloudFrontPrefix(command: AwsCommand) {
  const { PrefixLists } = (await command([
    "ec2",
    "describe-managed-prefix-lists",
    "--filters",
    "Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing"
  ])) as { PrefixLists?: { OwnerId: string; AddressFamily: string; PrefixListId: string }[] }
  const list = PrefixLists?.find((item) => item.OwnerId === "AWS" && item.AddressFamily === "IPv4")
  if (!list || !/^pl-[a-f0-9]+$/.test(list.PrefixListId)) {
    throw new Error("AWS did not return the CloudFront origin prefix list. Check the region and EC2 permissions.")
  }
  return list.PrefixListId
}

/** No shell expansion. In particular, credentials and ECR passwords never appear on a command line. */
export function awsCli(region: string): AwsCommand {
  return async (args, cwd) => {
    const { stdout } = await run(
      "aws",
      ["--region", region, ...args, "--output", "json", "--no-cli-pager", "--no-cli-auto-prompt"],
      {
        cwd,
        windowsHide: true,
        // CloudFormation's own bounded waiter can span an hour. The origin alone may need 15 minutes.
        timeout: args[1] === "wait" ? 0 : 900_000,
        maxBuffer: 16 * 1024 * 1024
      }
    ).catch((error: { stderr?: string }) => {
      const message = error.stderr ?? ""
      if (args[1] === "describe-stacks" && /ValidationError/.test(message) && /does not exist/.test(message)) {
        return { stdout: "null" }
      }
      if (args[1] === "head-bucket" && /\(404\)/.test(message)) {
        return { stdout: "null" }
      }
      if (args[1] === "describe-repositories" && /RepositoryNotFoundException/.test(message)) {
        return { stdout: "null" }
      }
      const code = message.match(/\(([a-zA-Z0-9.]+)\) when calling/)?.[1]
      throw new Error(
        `AWS ${args.slice(0, 2).join(" ")} failed${code ? " (" + code + ")" : ""}. Check the CLI profile, region and stack events.`
      )
    })
    if (args[1] === "get-login-password") {
      return stdout.trim()
    }
    return stdout.trim() ? JSON.parse(stdout) : {}
  }
}

export function docker(args: string[], cwd: string) {
  return new Promise<void>((resolve, reject) => {
    const operation = args[0] === "--config" ? args[2] : args[0]
    const task = spawn("docker", args, { cwd, windowsHide: true, stdio: ["ignore", "inherit", "inherit"] })
    task.once("error", reject)
    task.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`Docker ${operation} failed. Check the Docker daemon and registry permissions.`))
    )
  })
}
