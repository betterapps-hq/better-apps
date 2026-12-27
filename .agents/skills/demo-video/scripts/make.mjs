// Makes a demo video from a demo file. references/demo-file.md says what goes in one.
//
//     node make.mjs <demo.mjs> [--out <folder>] [--script | --voice | --rehearse]
//
// --script    prints the script with estimated times. Needs no other tools.
// --voice     makes the voiceover alone, to listen to and to get real times.
// --rehearse  runs every beat fast, without recording, and saves a picture of each.
// Without one of those, it makes the voice, records and builds the video.
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { actions, launch, sleep } from "./lib/browser.mjs"
import { artist, THEME } from "./lib/stills.mjs"
import { findBrowser, findEncoder, findFfmpeg, kokoro, missing } from "./lib/tools.mjs"
import { build, contactSheet, lengthOf, measure, secondsOf, writeSubtitles, writeVoice } from "./lib/video.mjs"

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    script: { type: "boolean" },
    voice: { type: "boolean" },
    rehearse: { type: "boolean" }
  }
})

// The voice starts just after the picture changes, which feels less abrupt than both at once.
const LEAD = 0.25
// How long the result of a beat's last action stays before the usual pause, so people can take it in.
const SETTLE = 0.5
// How fast Heart talks, for a guess at the length before there's a voice.
const WORDS_PER_SECOND = 3.1
const STARTED = Date.now()

/** Reads a demo file, fills in what it leaves out, and refuses one that can't work. */
async function read(file) {
  const demo = { ...(await import(pathToFileURL(file).href)).default }
  const from = (path) => (isAbsolute(path) ? path : join(dirname(file), path))
  const problems = []
  demo.voice ??= "af_heart"
  demo.speed ??= 1
  demo.hold ??= 0.5
  demo.captions ??= true
  demo.colorScheme ??= "light"
  demo.theme = { ...THEME, ...demo.theme }
  demo.size = { width: 1280, height: 720, scale: 1.5, ...demo.size }
  demo.recording &&= from(demo.recording)
  if (!demo.beats?.length) {
    throw new Error("The demo file needs `beats`.")
  }
  demo.beats = demo.beats.map((beat, index) => {
    const name = `Beat ${index + 1}`
    const covered = Boolean(beat.card ?? beat.image)
    if (demo.recording && (beat.run || covered || beat.at === undefined)) {
      problems.push(`${name} needs \`at\` and can't have \`run\`, \`card\` or \`image\`, because the picture is a recording.`)
    }
    if ((beat.run || beat.before) && !demo.url) {
      problems.push(`${name} does something in an app, so the demo needs a \`url\`.`)
    }
    if (!demo.recording && !covered && !demo.url) {
      problems.push(`${name} has nothing to show. Give it a \`card\` or an \`image\`, or give the demo a \`url\`.`)
    }
    if (!beat.say && !beat.run && !beat.seconds) {
      problems.push(`${name} needs \`say\`, \`run\` or \`seconds\`.`)
    }
    const caption = beat.caption ?? (covered ? "" : (beat.say ?? ""))
    if (demo.captions && caption.length > 130) {
      problems.push(`${name}'s caption is ${caption.length} letters, and 130 fit. Split the beat, or give it a shorter \`caption\`.`)
    }
    return {
      ...beat,
      covered,
      caption,
      image: beat.image && from(beat.image),
      voice: beat.voice ?? demo.voice,
      label: beat.name ?? beat.card?.title ?? beat.say ?? "no words"
    }
  })
  if (problems.length > 0) {
    throw new Error(problems.join("\n"))
  }
  return demo
}

const wordsIn = (text) => text?.split(/\s+/).filter(Boolean).length ?? 0
const clock = (seconds) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`

/** When each beat starts and ends, if nothing on screen takes longer than its line. */
function expect(demo) {
  let at = 0
  const beats = demo.beats.map((beat) => {
    const from = beat.at ?? at
    at = from + Math.max(beat.spoken + (beat.say ? LEAD : 0), beat.seconds ?? 0) + (beat.hold ?? demo.hold)
    return { beat, from }
  })
  return { beats, seconds: at }
}

/** Where each spoken line goes on the voice track. */
const spokenIn = ({ beats }) => beats.filter(({ beat }) => beat.wav).map(({ beat, from }) => ({ wav: beat.wav, at: from + LEAD }))

function printScript(demo, exact) {
  const { beats, seconds } = expect(demo)
  for (const [index, { beat, from }] of beats.entries()) {
    const shows = beat.card ? `[card: ${beat.card.title}]` : beat.image ? "[picture]" : ""
    console.log(`${String(index + 1).padStart(2)}  ${clock(from)}  ${[shows, beat.say ?? "(no words)"].filter(Boolean).join(" ")}`)
  }
  const words = demo.beats.reduce((sum, { say }) => sum + wordsIn(say), 0)
  console.log(`\n${words} words, ${exact ? "" : "about "}${clock(seconds)} if nothing on screen takes longer than its line`)
}

/** Makes every line that isn't there yet. Lines are kept by what they say, so an edit only remakes its own. */
function speak(demo, out) {
  const folder = join(out, "voice")
  mkdirSync(folder, { recursive: true })
  const lines = []
  for (const beat of demo.beats.filter(({ say }) => say)) {
    const key = createHash("sha256").update(JSON.stringify([beat.say, beat.voice, demo.speed])).digest("hex").slice(0, 16)
    beat.wav = join(folder, `${key}.wav`)
    if (!existsSync(beat.wav) && !lines.some(({ file }) => file === beat.wav)) {
      lines.push({ text: beat.say, voice: beat.voice, speed: demo.speed, file: beat.wav })
    }
  }
  if (lines.length > 0) {
    const { folder: home, python } = kokoro()
    const jobs = join(folder, "jobs.json")
    writeFileSync(jobs, JSON.stringify({ home, lines }))
    const script = fileURLToPath(new URL("./speak.py", import.meta.url))
    const { status, stderr, error } = spawnSync(python, [script, jobs], { encoding: "utf8" })
    rmSync(jobs)
    if (status !== 0) {
      throw new Error(`Kokoro couldn't say the lines:\n${error ?? stderr.slice(-2000)}`)
    }
  }
  for (const beat of demo.beats) {
    beat.spoken = beat.wav ? secondsOf(beat.wav) : 0
  }
}

/** How far into a beat's line these words end, going by how much of the line comes before them. */
function heardAt(beat, words) {
  const index = beat.say?.indexOf(words) ?? -1
  if (index < 0) {
    throw new Error(`heard("${words}") isn't in the line "${beat.say}"`)
  }
  return (beat.spoken * (index + words.length)) / beat.say.length
}

async function main(demoFile) {
  const demo = await read(demoFile)
  const out = resolve(flags.out ?? join(dirname(demoFile), "demo-output"))
  for (const beat of demo.beats) {
    beat.spoken = wordsIn(beat.say) / WORDS_PER_SECOND
  }
  if (flags.script) {
    printScript(demo, false)
    return
  }

  const speaks = demo.voice !== false && demo.beats.some(({ say }) => say)
  const draws = !demo.recording || demo.captions
  const gaps = missing({
    browser: draws && !flags.voice,
    voices: speaks && !flags.rehearse ? [...new Set(demo.beats.filter(({ say }) => say).map(({ voice }) => voice))] : []
  })
  if (gaps.length > 0) {
    throw new Error(`This computer is missing:\n${gaps.map(({ what, guide }) => `- ${what}. Follow ${guide}`).join("\n")}`)
  }
  // Videos don't belong in git, so a folder made here ignores itself. One that was already there may hold other things.
  if (mkdirSync(out, { recursive: true })) {
    writeFileSync(join(out, ".gitignore"), "*\n")
  }
  const ffmpeg = findFfmpeg()

  if (speaks && !flags.rehearse) {
    speak(demo, out)
  }
  if (flags.voice) {
    printScript(demo, true)
    const timed = demo.recording ? place(demo, ffmpeg) : expect(demo)
    writeVoice(join(out, "voiceover.wav"), spokenIn(timed), timed.seconds)
    console.log(`Listen: ${join(out, "voiceover.wav")}`)
    return
  }

  const { width, scale } = demo.size
  // H.264 only takes even sizes, so the caption strip grows until it and the picture above it both have one.
  const even = (size) => Math.abs((size * scale) / 2 - Math.round((size * scale) / 2)) < 0.001
  let stripHeight = demo.captions ? Math.round(demo.size.height * 0.105) : 0
  while (demo.captions && stripHeight < 200 && !(even(stripHeight) && even(demo.size.height - stripHeight))) {
    stripHeight += 1
  }
  const height = demo.size.height - stripHeight
  if (![width, height, stripHeight].every(even)) {
    throw new Error(`${width} x ${demo.size.height} at a scale of ${scale} doesn't come out in even pixels. Change \`size\`.`)
  }
  const pixels = { width: Math.round(width * scale), height: Math.round(height * scale) }

  const page = draws ? await launch(findBrowser(), { width, height, scale, colorScheme: demo.colorScheme }) : undefined
  let take
  try {
    const strips = new Map()
    if (page) {
      const draw = artist(page, demo.theme)
      for (const beat of demo.beats) {
        if (beat.covered) {
          beat.still = beat.image ? await draw.image(beat.image, width, height) : await draw.card(beat.card, width, height)
        }
      }
      for (const text of demo.captions ? new Set(["", ...demo.beats.map(({ caption }) => caption)]) : []) {
        strips.set(text, await draw.caption(text, width, stripHeight))
      }
    }
    if (flags.rehearse) {
      await rehearse(demo, page, out, ffmpeg)
      return
    }
    take = demo.recording ? place(demo, ffmpeg) : await record(demo, page, out)
    take.captions = demo.captions ? underneath(take, strips) : []
  } finally {
    await page?.close()
  }

  const title = (demo.title ?? "demo").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")
  const file = join(out, `${title}.mp4`)
  const lines = spokenIn(take)
  const voice = lines.length > 0 ? join(out, "voiceover.wav") : undefined
  if (voice) {
    writeVoice(voice, lines, take.seconds)
  }
  await build({
    ffmpeg,
    encoder: findEncoder(ffmpeg),
    out,
    file,
    seconds: take.seconds,
    frames: take.frames,
    recording: demo.recording,
    captions: take.captions,
    voice,
    width: pixels.width,
    height: pixels.height,
    background: demo.theme.background.replace("#", "0x")
  })
  writeSubtitles(
    join(out, `${title}.srt`),
    take.beats.map(({ beat, from, to }) => ({ words: beat.caption || beat.say, from, to }))
  )
  const sheet = join(out, "check.jpg")
  await contactSheet(ffmpeg, file, take.beats.map(({ from, to }) => Math.max(from, to - 0.1)), sheet)
  rmSync(join(out, "frames"), { recursive: true, force: true })
  report(ffmpeg, file, sheet, take)
}

/** Which caption strip shows when. A caption goes away when there's a long gap before the next one. */
function underneath({ beats, seconds }, strips) {
  const shown = [{ at: 0, bytes: strips.get("") }]
  for (const [index, { beat, from, to }] of beats.entries()) {
    shown.push({ at: from, bytes: strips.get(beat.caption) })
    if ((beats[index + 1]?.from ?? seconds) - to > 1.5) {
      shown.push({ at: to + 0.8, bytes: strips.get("") })
    }
  }
  return shown
}

/** Runs the beats while recording. Time only passes in the video while something should be seen. */
async function record(demo, page, out) {
  const folder = join(out, "frames")
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  const frames = []
  let latest
  let rolling = false
  let startedAt = 0
  let videoAt = 0
  const now = () => videoAt + (rolling ? Date.now() / 1000 - startedAt : 0)
  const roll = () => {
    if (!rolling) {
      startedAt = Date.now() / 1000
      rolling = true
    }
  }
  const pause = () => {
    videoAt = now()
    rolling = false
  }
  let covered = true
  const keep = (bytes, at) => {
    const file = join(folder, `${String(frames.length).padStart(6, "0")}.jpg`)
    writeFileSync(file, bytes)
    frames.push({ file, at })
  }
  page.on("Page.screencastFrame", ({ data, sessionId, metadata }) => {
    void page.send("Page.screencastFrameAck", { sessionId }).catch(() => {})
    latest = Buffer.from(data, "base64")
    if (rolling && !covered) {
      keep(latest, Math.max(videoAt + metadata.timestamp - startedAt, frames.at(-1)?.at ?? 0))
    }
  })

  let current
  const t = actions(page, { url: demo.url, rehearsal: false, heard: (words) => heardIn(current, words, now) })
  if (demo.url) {
    await t.open(demo.url)
    await demo.setup?.(t)
  }
  await page.send("Page.startScreencast", {
    format: "jpeg",
    quality: 92,
    maxWidth: 4096,
    maxHeight: 4096,
    everyNthFrame: 1
  })

  const beats = []
  for (const [index, beat] of demo.beats.entries()) {
    try {
      if (beat.before) {
        pause()
        await beat.before(t)
        await sleep(300)
      }
      if (!beat.still) {
        for (let wait = 0; !latest && wait < 50; wait++) {
          await sleep(100)
        }
      }
      const from = now()
      covered = Boolean(beat.still)
      keep(beat.still ?? latest, from)
      roll()
      current = { beat, from }
      await beat.run?.(t)
      const acted = now()
      const hold = beat.hold ?? demo.hold
      const said = from + Math.max(beat.spoken + (beat.spoken ? LEAD : 0), beat.seconds ?? 0) + hold
      const until = beat.run && !covered ? Math.max(said, acted + SETTLE + hold) : said
      await sleep(Math.max(0, until - now()) * 1000)
      beats.push({ beat, from, to: now(), quiet: beat.wav ? acted - from - LEAD - beat.spoken : 0 })
    } catch (error) {
      throw new Error(`Beat ${index + 1} (${beat.label}) failed. ${error.message}`)
    }
  }
  await sleep(1200)
  const seconds = now()
  rolling = false
  await page.send("Page.stopScreencast")
  return { frames, beats, seconds }
}

const heardIn = ({ beat, from }, words, now) => Math.max(0, (from + LEAD + heardAt(beat, words) - now()) * 1000)

/** Lays the lines over a recording that already exists. */
function place(demo, ffmpeg) {
  const seconds = lengthOf(ffmpeg, demo.recording)
  const beats = demo.beats.map((beat) => ({ beat, from: beat.at, to: beat.at + LEAD + beat.spoken, quiet: 0 }))
  const problems = beats.flatMap(({ to }, index) => {
    const limit = beats[index + 1]?.from ?? seconds
    return to > limit ? [`Beat ${index + 1} is ${(to - limit).toFixed(1)} seconds too long for the time it has.`] : []
  })
  if (problems.length > 0) {
    throw new Error(problems.join("\n"))
  }
  return { beats, seconds }
}

async function rehearse(demo, page, out, ffmpeg) {
  if (demo.recording) {
    place(demo, ffmpeg)
    console.log("The lines fit the recording.")
    return
  }
  const folder = join(out, "rehearsal")
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  const picture = async () =>
    Buffer.from((await page.send("Page.captureScreenshot", { format: "jpeg", quality: 85 })).data, "base64")
  let current
  const t = actions(page, { url: demo.url, rehearsal: true, heard: (words) => heardAt(current, words) })
  if (demo.url) {
    await t.open(demo.url)
    await demo.setup?.(t)
  }
  for (const [index, beat] of demo.beats.entries()) {
    current = beat
    const number = String(index + 1).padStart(2, "0")
    try {
      await beat.before?.(t)
      await beat.run?.(t)
    } catch (error) {
      const file = join(folder, `${number}-failed.jpg`)
      writeFileSync(file, await picture())
      throw new Error(`Beat ${index + 1} (${beat.label}) failed. ${error.message}\nIt looked like this: ${file}`)
    }
    await sleep(250)
    writeFileSync(join(folder, `${number}.jpg`), beat.still ?? (await picture()))
    console.log(`ok  ${number}  ${beat.label}`)
  }
  console.log(`\nEvery beat ran. Look at the pictures in ${folder}`)
}

function report(ffmpeg, file, sheet, take) {
  const { size, length, mean, peak } = measure(ffmpeg, file)
  for (const [index, { beat, from, to, quiet }] of take.beats.entries()) {
    const note = quiet > 2.5 ? `  <- ${quiet.toFixed(1)}s with no words after the line` : ""
    console.log(`${String(index + 1).padStart(2)}  ${clock(from)} to ${clock(to)}  ${beat.label}${note}`)
  }
  const took = Math.round((Date.now() - STARTED) / 1000)
  console.log(`\nVideo:   ${file}\nSize:    ${size}, ${length}\nSound:   ${mean ? `${mean} dB on average, ${peak} dB at most` : "none"}`)
  console.log(`Took:    ${Math.floor(took / 60)} min ${took % 60} s to make the voice, record and build\nLook at: ${sheet}`)
}

const demoFile = resolve(positionals[0] ?? "")
if (!positionals[0] || !existsSync(demoFile)) {
  console.error("Usage: node make.mjs <demo.mjs> [--out <folder>] [--script | --voice | --rehearse]")
  process.exit(2)
}
try {
  await main(demoFile)
} catch (error) {
  console.error(`\n${error.message}`)
  process.exit(1)
}
