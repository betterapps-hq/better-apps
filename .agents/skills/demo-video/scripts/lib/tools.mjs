// Finds the programs a demo needs. Each can be pointed at with an environment variable.
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { homedir, platform } from "node:os"
import { delimiter, join, resolve } from "node:path"

const home = homedir()
const windows = platform() === "win32"

function onPath(name) {
  const names = windows ? [`${name}.exe`] : [name]
  return (process.env.PATH ?? "")
    .split(delimiter)
    .flatMap((folder) => names.map((file) => join(folder, file)))
    .find((file) => existsSync(file))
}

/** Follows folders whose names start with each part, newest first, as in "chromium-" for "chromium-1255". */
function newest(folder, ...parts) {
  const [part, ...rest] = parts
  if (part === undefined) {
    return existsSync(folder) ? folder : undefined
  }
  const names = existsSync(folder) ? readdirSync(folder).filter((name) => name.startsWith(part)) : []
  names.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  for (const name of names) {
    const found = newest(join(folder, name), ...rest)
    if (found) {
      return found
    }
  }
}

export function findFfmpeg() {
  return process.env.DEMO_FFMPEG || onPath("ffmpeg")
}

/** The best H.264 encoder this ffmpeg has, with its quality settings, or undefined. */
export function findEncoder(ffmpeg) {
  const { stdout } = spawnSync(ffmpeg, ["-hide_banner", "-encoders"], { encoding: "utf8" })
  const known = [
    ["libx264", "-preset", "medium", "-crf", "18"],
    ["h264_videotoolbox", "-b:v", "8M"],
    ["h264_mf", "-b:v", "8M"],
    ["libopenh264", "-b:v", "8M"]
  ]
  return known.find(([name]) => new RegExp(`\\s${name}\\s`).test(stdout ?? ""))
}

/** Any browser built on Chromium will do. */
export function findBrowser() {
  if (process.env.DEMO_BROWSER) {
    return process.env.DEMO_BROWSER
  }
  const installed = {
    win32: [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA]
      .filter(Boolean)
      .flatMap((folder) => [
        join(folder, "Google/Chrome/Application/chrome.exe"),
        join(folder, "Microsoft/Edge/Application/msedge.exe"),
        join(folder, "Chromium/Application/chrome.exe"),
        join(folder, "BraveSoftware/Brave-Browser/Application/brave.exe")
      ]),
    darwin: ["/Applications", join(home, "Applications")].flatMap((folder) =>
      ["Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser"].map((name) =>
        join(folder, `${name}.app/Contents/MacOS/${name}`)
      )
    )
  }[platform()]?.find((file) => existsSync(file))
  if (installed) {
    return installed
  }
  const named = ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"]
  for (const name of named) {
    const found = onPath(name)
    if (found) {
      return found
    }
  }
  const exe = windows ? ".exe" : ""
  const playwright =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    { win32: join(process.env.LOCALAPPDATA ?? home, "ms-playwright"), darwin: join(home, "Library/Caches/ms-playwright") }[
      platform()
    ] ||
    join(home, ".cache/ms-playwright")
  const puppeteer = join(home, ".cache/puppeteer/chrome-headless-shell")
  return (
    newest(playwright, "chromium_headless_shell-", "chrome-headless-shell-", `chrome-headless-shell${exe}`) ??
    newest(playwright, "chromium_headless_shell-", "chrome-", `headless_shell${exe}`) ??
    newest(puppeteer, "", "chrome-headless-shell-", `chrome-headless-shell${exe}`)
  )
}

/** Where get_kokoro.py puts Kokoro, and the files in it. */
export function kokoro() {
  const folder = resolve(process.env.KOKORO_HOME || join(home, ".cache", "kokoro"))
  return {
    folder,
    python: join(folder, ".venv", windows ? "Scripts/python.exe" : "bin/python"),
    model: join(folder, "model", "model.onnx"),
    voice: (name) => join(folder, "model", "voices", `${name}.bin`)
  }
}

const wrong = (name) => (process.env[name] ? ` (${name} is ${process.env[name]}, which doesn't work)` : "")

/** What's missing, as a list of { what, guide }. `needs` says which tools this demo uses. */
export function missing({ browser = true, voices = ["af_heart"] } = {}) {
  const gaps = []
  const add = (what, guide) => gaps.push({ what, guide: `references/${guide}` })
  if (Number(process.versions.node.split(".")[0]) < 22) {
    add(`Node 22 or newer (this is ${process.version})`, "install-browser.md")
  }
  const ffmpeg = findFfmpeg()
  if (!ffmpeg || spawnSync(ffmpeg, ["-version"]).status !== 0) {
    add(`ffmpeg${wrong("DEMO_FFMPEG")}`, "install-ffmpeg.md")
  } else if (!findEncoder(ffmpeg)) {
    add(`an H.264 encoder in ${ffmpeg}`, "install-ffmpeg.md")
  }
  if (browser && !existsSync(findBrowser() ?? "")) {
    add(`Chrome, Edge, Chromium or Brave${wrong("DEMO_BROWSER")}`, "install-browser.md")
  }
  if (voices.length > 0) {
    const { folder, python, model, voice } = kokoro()
    if (!existsSync(python) || !existsSync(model)) {
      add(`Kokoro in ${folder}`, "install-kokoro.md")
    } else {
      for (const name of voices.filter((each) => !existsSync(voice(each)))) {
        add(`the voice ${name} in ${folder}`, "install-kokoro.md")
      }
    }
  }
  return gaps
}
