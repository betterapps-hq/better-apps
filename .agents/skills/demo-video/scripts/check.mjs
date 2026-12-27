// Says which of the tools a demo needs are on this computer, and which guide installs each missing one.
//
//     node check.mjs [voice ...]
import { findBrowser, findEncoder, findFfmpeg, kokoro, missing } from "./lib/tools.mjs"

const named = process.argv.slice(2)
const voices = named.length > 0 ? named : ["af_heart"]
const gaps = missing({ voices })
const ffmpeg = findFfmpeg()

console.log(`node     ${process.version}`)
console.log(`ffmpeg   ${ffmpeg ? `${ffmpeg} (${findEncoder(ffmpeg)?.[0] ?? "no H.264 encoder"})` : "missing"}`)
console.log(`browser  ${findBrowser() ?? "missing"}`)
console.log(`kokoro   ${kokoro().folder}`)
if (gaps.length === 0) {
  console.log(`\nReady to make a demo with ${voices.join(", ")}.`)
} else {
  console.log(`\nMissing:\n${gaps.map(({ what, guide }) => `- ${what}. Follow ${guide}`).join("\n")}`)
  process.exitCode = 1
}
