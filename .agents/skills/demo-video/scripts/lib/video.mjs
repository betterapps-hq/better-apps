// Turns frames, caption strips and spoken lines into one video.
import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import { closeSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs"
import { join } from "node:path"

const FPS = 30
const RATE = 24_000

/** The samples of a 16-bit mono .wav made by speak.py. */
function samplesOf(file) {
  const bytes = readFileSync(file)
  for (let at = 12; at < bytes.length; at += 8 + bytes.readUInt32LE(at + 4)) {
    if (bytes.toString("latin1", at, at + 4) === "data") {
      return bytes.subarray(at + 8, at + 8 + bytes.readUInt32LE(at + 4))
    }
  }
  throw new Error(`${file} isn't a .wav file`)
}
export const secondsOf = (file) => samplesOf(file).length / 2 / RATE

/** Writes one .wav with each line at its time, in seconds. */
export function writeVoice(file, lines, seconds) {
  const sound = Buffer.alloc(Math.ceil(seconds * RATE) * 2)
  for (const { wav, at } of lines) {
    samplesOf(wav).copy(sound, Math.round(at * RATE) * 2)
  }
  const head = Buffer.alloc(44)
  head.write("RIFF", 0)
  head.writeUInt32LE(36 + sound.length, 4)
  head.write("WAVEfmt ", 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(RATE, 24)
  head.writeUInt32LE(RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write("data", 36)
  head.writeUInt32LE(sound.length, 40)
  writeFileSync(file, Buffer.concat([head, sound]))
}

const stamp = (seconds) =>
  new Date(Math.max(0, seconds) * 1000).toISOString().slice(11, 23).replace(".", ",")
export function writeSubtitles(file, beats) {
  const shown = beats.filter(({ words }) => words)
  writeFileSync(
    file,
    shown.map(({ words, from, to }, index) => `${index + 1}\n${stamp(from)} --> ${stamp(to)}\n${words}\n`).join("\n")
  )
}

/** Runs ffmpeg, and says what it said if it fails. */
async function run(ffmpeg, args) {
  const child = spawn(ffmpeg, ["-hide_banner", "-nostdin", "-v", "error", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] })
  let problem = ""
  child.stderr.on("data", (part) => (problem = (problem + part).slice(-4000)))
  const [code] = await once(child, "close")
  if (code !== 0) {
    throw new Error(`ffmpeg failed:\n${problem}`)
  }
}

/**
 * Writes a steady 30 pictures a second to one file, from pictures that say when they start. ffmpeg reads two of these at
 * once, the picture and the captions, and only one could be piped to it.
 */
function writePictures(file, pictures, seconds) {
  const target = openSync(file, "w")
  let index = 0
  let loaded = -1
  let bytes
  for (let frame = 0; frame < Math.round(seconds * FPS); frame++) {
    while (pictures[index + 1] && pictures[index + 1].at <= frame / FPS + 0.001) {
      index += 1
    }
    if (loaded !== index) {
      bytes = pictures[index].bytes ?? readFileSync(pictures[index].file)
      loaded = index
    }
    writeSync(target, bytes)
  }
  closeSync(target)
}

// Pictures come from the browser in full-range colour. Players expect HD video in limited-range BT.709. Without the flags,
// ffmpeg rounds down and everything comes out slightly darker than the app.
const COLOUR =
  "scale=in_range=full:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,setsar=1"
const TAGS = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]

/**
 * Puts it together. The picture is `frames`, or an existing `recording` fitted to width x height. `captions` are
 * strips that go under it, or empty for none.
 */
export async function build({ ffmpeg, encoder, out, file, seconds, frames, recording, captions, voice, width, height, background }) {
  const [codec, ...quality] = encoder
  const pictures = (name, list) => {
    const target = join(out, `${name}.mjpeg`)
    writePictures(target, list, seconds)
    inputs.push("-f", "image2pipe", "-framerate", `${FPS}`, "-c:v", "mjpeg", "-i", target)
    return target
  }
  const inputs = []
  const temporary = []
  let filter
  if (recording) {
    inputs.push("-i", recording)
    filter = `[0:v]fps=${FPS},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${background},setsar=1,format=yuv420p[picture]`
  } else {
    temporary.push(pictures("picture", frames))
    filter = `[0:v]${COLOUR}[picture]`
  }
  let next = 1
  let shown = "[picture]"
  if (captions.length > 0) {
    temporary.push(pictures("captions", captions))
    filter += `;[${next++}:v]${COLOUR}[captions];[picture][captions]vstack[all]`
    shown = "[all]"
  }
  const sound = []
  if (voice) {
    inputs.push("-i", voice)
    // The loudness that video sites play at, so nobody reaches for the volume. Stereo, because ffmpeg's own AAC encoder
    // can stall on speech in one channel at a high bitrate.
    filter += `;[${next++}:a]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo[voice]`
    sound.push("-map", "[voice]", "-c:a", "aac", "-b:a", "160k")
  }
  const video = ["-map", shown, "-c:v", codec, ...quality, ...TAGS]
  await run(ffmpeg, [...inputs, "-filter_complex", filter, ...video, ...sound, "-t", seconds.toFixed(3), "-movflags", "+faststart", file])
  for (const each of temporary) {
    rmSync(each)
  }
}

/** One picture of the video at each of these times, in a grid, to look the whole thing over at once. */
export async function contactSheet(ffmpeg, video, times, file) {
  const wanted = times.map((time) => `eq(n,${Math.round(time * FPS)})`).join("+")
  const columns = Math.min(3, times.length)
  await run(ffmpeg, [
    "-i",
    video,
    "-vf",
    `select='${wanted}',scale=640:-2,tile=${columns}x${Math.ceil(times.length / columns)}:padding=6`,
    "-frames:v",
    "1",
    "-update",
    "1",
    file
  ])
}

/** The mean and peak loudness, and how long the file really is. */
export function measure(ffmpeg, video) {
  const { stderr } = spawnSync(ffmpeg, ["-hide_banner", "-i", video, "-vn", "-af", "volumedetect", "-f", "null", "-"], {
    encoding: "utf8"
  })
  const number = (pattern) => pattern.exec(stderr)?.[1]
  return {
    size: number(/Video:.*?(\d{3,5}x\d{3,5})/),
    length: number(/Duration: ([\d:.]+)/),
    mean: number(/mean_volume: (\S+) dB/),
    peak: number(/max_volume: (\S+) dB/)
  }
}

export function lengthOf(ffmpeg, video) {
  const { stderr } = spawnSync(ffmpeg, ["-hide_banner", "-i", video], { encoding: "utf8" })
  const found = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr)
  if (!found) {
    throw new Error(`ffmpeg couldn't read ${video}:\n${stderr.slice(-600)}`)
  }
  return Number(found[1]) * 3600 + Number(found[2]) * 60 + Number(found[3])
}
