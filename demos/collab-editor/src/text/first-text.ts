// What each letter says before anyone changes it.
import { Doc, encodeStateAsUpdate, XmlElement, XmlText } from "yjs"
import { letterOf, type Letter } from "../letters"
import { textField } from "./protocol"

type Attribute = string | number | boolean

function element(name: string, children: (XmlElement | XmlText)[], attributes: Record<string, Attribute> = {}) {
  const made = new XmlElement<Record<string, Attribute>>(name)
  for (const [key, value] of Object.entries(attributes)) {
    made.setAttribute(key, value)
  }
  made.insert(0, children)
  // Yjs types an element as having only text attributes, but keeps whatever it's given, as the editor does.
  return made as XmlElement
}

/** Words in a row, each with its marks as the editor names them. */
function words(...runs: (string | { italic: string })[]): XmlText {
  const text = new XmlText()
  let end = 0
  for (const run of runs) {
    const [said, marks] = typeof run === "string" ? [run, {}] : [run.italic, { italic: {} }]
    text.insert(end, said, marks)
    end += said.length
  }
  return text
}

const heading = (said: string) => element("heading", [words(said)], { level: 2 })
const paragraph = (...runs: Parameters<typeof words>) => element("paragraph", [words(...runs)])
const toDo = (said: string, checked = false) => element("taskItem", [paragraph(said)], { checked })

const bodies: Readonly<Record<Letter["id"], () => XmlElement[]>> = {
  "next-program": () => [
    paragraph(
      "The engine does ",
      { italic: "whatever we know how to order it to do" },
      ", so write it down before you build it. Knowing is the work."
    ),
    heading("Keep the good bugs"),
    paragraph(
      "We taped ours into the logbook, and it’s the only page anyone asks to see. Write down what broke, what you tried and when."
    ),
    heading("Before you hand it on"),
    element("taskList", [
      toDo("Check the arithmetic by hand", true),
      toDo("Say who to call when it stops"),
      toDo("Sign it, all of you")
    ]),
    heading("Leave room for the reader"),
    paragraph("Someone will open this in forty years, with nobody left to ask. Tell them what you weren’t sure of."),
    heading("Say when to stop"),
    paragraph("A program that never ends is easy to write by accident. Decide what done looks like, and put it first.")
  ],
  "night-shift": () => [
    paragraph("It runs warm after midnight and it sounds worse than it is. Give it an hour before you call anyone."),
    heading("What to listen for"),
    paragraph("One slow click is a relay. Two in a row is the tape, and the tape can’t wait until morning."),
    heading("Before you leave"),
    element("taskList", [toDo("Label every tape"), toDo("Write down when it stopped, and what it was doing")])
  ]
}

/** A letter's first text, as the update that makes it. */
export function firstText(letterId: string): Uint8Array {
  const letter = letterOf(letterId)
  if (!letter) {
    throw new Error(`There's no letter called "${letterId}".`)
  }
  const doc = new Doc()
  doc.getXmlFragment(textField).insert(0, [element("title", [words(letter.title)]), ...bodies[letter.id]()])
  return encodeStateAsUpdate(doc)
}
