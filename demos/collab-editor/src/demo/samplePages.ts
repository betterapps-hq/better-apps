// What the sample space's pages say. The rooms import it too, so nothing here may use the app's server.

/** Words in a row, some of them in italics. */
export type SampleWords = readonly (string | { italic: string })[]

export type SampleBlock =
  | { heading: string }
  | { words: SampleWords }
  | { toDos: readonly { text: string; isDone?: boolean }[] }

export interface SamplePage {
  id: string
  title: string
  blocks: readonly SampleBlock[]
}

const line = (...words: SampleWords): SampleBlock => ({ words })

export const samplePages: readonly [SamplePage, ...SamplePage[]] = [
  {
    id: "open-day-plan",
    title: "How we get through open day",
    blocks: [
      line(
        "Doors at ten, and ",
        { italic: "nobody touches the big red switch" },
        ", not even to show someone what it does. We still don’t know."
      ),
      { heading: "Show them the moth" },
      line(
        "It’s taped into the logbook, and it’s the only page anyone asks to see. Keep the book open at the table by the door."
      ),
      { heading: "Before the doors open" },
      {
        toDos: [
          { text: "Check the sums on the big board", isDone: true },
          { text: "Say who to call when it stops" },
          { text: "Find the key to the side door" }
        ]
      },
      { heading: "Leave time for questions" },
      line("Someone will ask if it can think. Alan has that one, and he has asked for a chair and twenty minutes."),
      { heading: "Say when to stop" },
      line("Last visitors in at four. The machine goes off at five, and so do we.")
    ]
  },
  {
    id: "open-day-order",
    title: "Running order",
    blocks: [
      line("Ten: doors open, with Grace at the front."),
      line("Eleven: Katherine races the machine. She usually wins."),
      line("Noon: sandwiches, if Ada remembers."),
      line("Two: Alan takes questions, sitting down."),
      line("Four: last visitors in."),
      line("Five: switch it off, and count the visitors out.")
    ]
  },
  {
    id: "open-day-bringing",
    title: "Who’s bringing what",
    blocks: [
      line("Grace: the long table, and the moth."),
      line("Alan: one chair."),
      line("Katherine: chalk, both colors."),
      line("Ada: sandwiches, again."),
      line("Nobody has offered a kettle yet.")
    ]
  },
  {
    id: "open-day-last-year",
    title: "What broke last year",
    blocks: [
      line("The third cabinet, twice. The tea urn. Alan’s patience, at around four o’clock."),
      line("We never found the second key, so the side door was propped open with a stool.")
    ]
  },
  {
    id: "open-day-questions",
    title: "Questions we get asked",
    blocks: [
      line("Can it think? Can it play chess? Is it always this loud? Where are the toilets?"),
      line("Maybe, badly, yes, and past the second cabinet on the left.")
    ]
  },
  {
    id: "open-day-sign",
    title: "The sign for the door",
    blocks: [
      line("Welcome. Please don’t touch the big red switch."),
      line("Alan would like a longer version. Alan is welcome to write it.")
    ]
  }
]
