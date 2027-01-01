import { createInterface } from "node:readline/promises"
import { run } from "./cli.js"

async function confirm(question: string) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^(y|yes)$/i.test((await prompt.question(question)).trim())
  } finally {
    prompt.close()
  }
}

process.exitCode = await run(process.argv.slice(2), {
  ...(process.stdin.isTTY && process.stdout.isTTY ? { confirm } : {}),
  cwd: process.cwd(),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text)
})
