// Photos of the sample places, made by an AI. Each is loaded when it's asked for, so a page never has them all.
import type { locations } from "./sampleStudio"

type Place = (typeof locations)[number]
export type PhotoName = Place["id"] | Place["rooms"][number]["id"]

const files = import.meta.glob<string>("./photos/*.webp", { query: "?inline", import: "default" })

/** A photo's address, which holds the photo itself. */
export const photoAddress = async (name: PhotoName): Promise<string> => files[`./photos/${name}.webp`]!()

export async function samplePhoto(name: PhotoName) {
  const [, data = ""] = (await photoAddress(name)).split(",")
  const body = Uint8Array.from(atob(data), (character) => character.charCodeAt(0))
  return { name: `${name}.webp`, contentType: "image/webp", body }
}
