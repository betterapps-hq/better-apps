import { execFile } from "node:child_process"
import { URL, fileURLToPath } from "node:url"
import { promisify } from "node:util"

const run = promisify(execFile)
export type Command = (args: string[], cwd?: string) => Promise<unknown>

/** Use the pinned CLI with its profile, also on Windows where cf itself can be a shell shim. */
export function cli(accountId?: string): Command {
  return async (args, cwd) => {
    const entry = fileURLToPath(new URL("./bin/cf", import.meta.resolve("cf/package.json")))
    const env = { ...process.env, CI: "true", ...(accountId ? { CLOUDFLARE_ACCOUNT_ID: accountId } : {}) }
    const { stdout } = await run(process.execPath, [entry, ...args], {
      cwd,
      env,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      timeout: 300_000
    }).catch((error: { stderr?: string }) => {
      // Never propagate execFile's command, environment, SQL or secret file contents.
      const detail = error.stderr?.split("\n").find((line) => line.includes('"error"'))
      let message = ""
      if (detail) {
        try {
          const decoded = JSON.parse(detail)
          if (typeof decoded.error?.message === "string") {
            message = decoded.error.message.slice(0, 400)
          }
        } catch {
          // Non-JSON diagnostics may include the command line.
        }
      }
      throw new Error(
        `Cloudflare could not run cf ${args.slice(0, 2).join(" ")}. ${message || "Check your CLI session and account permissions."}`
      )
    })
    if (!stdout.trim()) {
      return null
    }
    return JSON.parse(stdout)
  }
}

export async function accountFor(accountId?: string, command = cli(accountId)) {
  const auth = (await command(["auth", "whoami"])) as { authenticated: boolean; accounts: { id: string }[] }
  const selected = accountId?.toLowerCase() ?? process.env.CLOUDFLARE_ACCOUNT_ID?.toLowerCase()
  const account = selected ?? (auth.accounts?.length === 1 ? auth.accounts[0]?.id : undefined)
  if (
    !auth.authenticated ||
    !account ||
    !/^[a-f0-9]{32}$/.test(account) ||
    !auth.accounts?.some((a) => a.id === account)
  ) {
    throw new Error("Sign in with cf auth login and select an accessible Cloudflare account with accountId.")
  }
  return account
}
