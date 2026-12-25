import { defineAnchor } from "@better-apps/anchors"
import { z } from "zod"
// With its extension, because generating the schema loads this file in Node without a bundler.
import { place } from "../roomRules.ts"

/** The most of the commented words a thread keeps, to show above it. */
export const mostQuoted = 300

/** The words a thread is about: where they start and end, which moves with the text, and what they said. */
const words = z.object({ anchor: place, head: place, quote: z.string().min(1).max(mostQuoted) })

export type Words = z.infer<typeof words>

export const wordsAnchor = defineAnchor({ kind: "words", schema: words })
