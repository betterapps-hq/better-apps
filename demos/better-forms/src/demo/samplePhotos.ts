// Photos of the things people bring, and the covers, made by an AI. Each is loaded when it's asked for.

/** The photos in `photos`. */
export type PhotoName =
  | "bear"
  | "bicycle"
  | "desk-lamp"
  | "headphones"
  | "jacket"
  | "kettle"
  | "radio"
  | "toaster"
  | "repair-cover"
  | "choir-cover"

const files = import.meta.glob<string>("./photos/*.webp", { query: "?inline", import: "default" })

export async function samplePhoto(name: PhotoName) {
  const [, data = ""] = (await files[`./photos/${name}.webp`]!()).split(",")
  const body = Uint8Array.from(atob(data), (character) => character.charCodeAt(0))
  return { name: `${name}.webp`, contentType: "image/webp", body }
}
