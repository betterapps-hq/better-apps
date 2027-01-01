import { execFile, spawn } from "node:child_process"
import { promisify } from "node:util"

const run = promisify(execFile)
export type AwsCommand = (args: string[], directory?: string) => Promise<unknown>

/** No shell expansion. In particular, credentials and ECR passwords never appear on a command line. */
export function awsCli(region: string): AwsCommand {
  return async (args, cwd) => {
    const { stdout } = await run(
      "aws",
      ["--region", region, ...args, "--output", "json", "--no-cli-pager", "--no-cli-auto-prompt"],
      {
        cwd,
        windowsHide: true,
        timeout: 900_000,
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

export function docker(args: string[], cwd: string, password?: string) {
  return new Promise<void>((resolve, reject) => {
    const task = spawn("docker", args, { cwd, windowsHide: true, stdio: ["pipe", "inherit", "inherit"] })
    task.once("error", reject)
    task.stdin.on("error", reject)
    task.stdin.end(password)
    task.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`Docker ${args[0]} failed. Check the Docker daemon and registry permissions.`))
    )
  })
}
