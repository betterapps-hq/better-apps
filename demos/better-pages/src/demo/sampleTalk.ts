// What the sample space's people did before the first visitor came: who wrote what, when, and what they said about it.
import type { ReactionTypes } from "../appTypes"

export type SamplePerson = "ada" | "grace" | "alan" | "katherine" | "dorothy"

const minute = 1
const hour = 60 * minute
const day = 24 * hour

/** Who changed each sample page last, and how many minutes ago. */
export const sampleChanges: Readonly<Record<string, { by: SamplePerson; ago: number }>> = {
  "open-day-plan": { by: "katherine", ago: 2 * minute },
  "open-day-order": { by: "dorothy", ago: 25 * minute },
  "open-day-bringing": { by: "alan", ago: 4 * hour },
  "open-day-last-year": { by: "katherine", ago: day + hour },
  "open-day-questions": { by: "grace", ago: day + 3 * hour },
  "open-day-sign": { by: "ada", ago: 4 * day }
}

export interface SampleComment {
  by: SamplePerson
  /** Minutes ago. */
  ago: number
  /** With mentions such as `@ada`. */
  text: string
  reactions?: readonly (readonly [SamplePerson, ReactionTypes["emoji"]])[]
  /** A file on it, with its size in kilobytes. */
  file?: { name: string; size: number }
}

export interface SampleThread {
  pageId: string
  /** The words in the page it's about. */
  quote: string
  comments: readonly [SampleComment, ...SampleComment[]]
  /** Who resolved it, when someone did. */
  resolvedBy?: SamplePerson
}

const plan = "open-day-plan"

export const sampleThreads: readonly SampleThread[] = [
  {
    pageId: plan,
    quote: "Alan has that one",
    comments: [{ by: "dorothy", ago: day, text: "Does Alan know he has that one?" }]
  },
  {
    pageId: plan,
    quote: "We still don’t know",
    comments: [{ by: "grace", ago: 2 * hour, text: "@ada, can I cut this bit? You say it better further down." }]
  },
  {
    pageId: plan,
    quote: "Check the sums on the big board",
    comments: [
      { by: "katherine", ago: 95, text: "I got a different answer on line nine. Checking it again now." },
      { by: "alan", ago: 84, text: "It was my sevens. They look like ones." },
      { by: "katherine", ago: 78, text: "They do. The answer’s fine.", reactions: [["alan", "😄"]] }
    ]
  },
  {
    pageId: plan,
    quote: "nobody touches the big red switch",
    comments: [
      { by: "alan", ago: 64, text: "What does it do?" },
      { by: "ada", ago: 57, text: "We don’t know. @grace has the manual." },
      {
        by: "grace",
        ago: 48,
        text: "Found it. Page 72 just says “don’t”.",
        reactions: [
          ["ada", "👍"],
          ["katherine", "👍"]
        ],
        file: { name: "switch-manual.pdf", size: 1229 }
      }
    ]
  },
  {
    pageId: plan,
    quote: "Doors at ten",
    resolvedBy: "ada",
    comments: [
      { by: "grace", ago: 2 * day, text: "Ten or half past?" },
      { by: "ada", ago: 2 * day - 20, text: "Ten. Half past is when people give up and go home." }
    ]
  },
  {
    pageId: plan,
    quote: "It’s taped into the logbook",
    resolvedBy: "grace",
    comments: [
      { by: "alan", ago: 2 * day - hour, text: "Is the tape still holding?" },
      { by: "grace", ago: 2 * day - 2 * hour, text: "New tape as of this morning.", reactions: [["alan", "🎉"]] }
    ]
  },
  {
    pageId: plan,
    quote: "Find the key to the side door",
    resolvedBy: "katherine",
    comments: [{ by: "katherine", ago: 3 * day, text: "I’ve checked every drawer but Alan’s." }]
  },
  {
    pageId: plan,
    quote: "a chair and twenty minutes",
    resolvedBy: "alan",
    comments: [
      { by: "grace", ago: 3 * day - hour, text: "Can he do it in ten?" },
      { by: "alan", ago: 3 * day - 2 * hour, text: "He can do it in twenty." }
    ]
  },
  {
    pageId: plan,
    quote: "Last visitors in at four",
    resolvedBy: "ada",
    comments: [{ by: "dorothy", ago: day + 2 * hour, text: "Last year someone was still in the cloakroom at six." }]
  },
  {
    pageId: "open-day-bringing",
    quote: "one chair",
    comments: [{ by: "alan", ago: 4 * hour, text: "@ada, do I really get only one chair?" }]
  },
  {
    pageId: "open-day-order",
    quote: "Katherine races the machine",
    comments: [{ by: "katherine", ago: day, text: "@ada, can you check my sums before I chalk them up?" }]
  }
]
