import { useCursors, usePresence, useTextSelections, useTyping } from "@better-apps/presence/react"
import { useServerFn } from "@tanstack/react-start"
import { useRef, useState, type RefObject } from "react"
import type { Invoice } from "./demo"
import { colorOf, nameOf, PeopleHere, type InvoiceTypes, type Someone } from "./people-here"
import { closeRoom, listPeople } from "./room.functions"

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const subjectOf = ({ id }: Invoice) => ({ subjectType: "invoice", subjectId: id }) as const

/** An invoice, with everyone else who has it open. */
export function InvoicePage({ invoice }: { invoice: Invoice }) {
  const sheet = useRef<HTMLElement>(null)
  const presence = usePresence<InvoiceTypes>(subjectOf(invoice), {
    metadata: { selectedRows: [], activeField: null }
  })
  const { me, others, update } = presence
  const selectedRows = me?.metadata?.selectedRows ?? []
  const toggle = (row: string) =>
    update({
      selectedRows: selectedRows.includes(row) ? selectedRows.filter((id) => id !== row) : [...selectedRows, row]
    })
  const editorOf = (field: string) => others.find(({ metadata }) => metadata?.activeField === field)
  const editing = (field: string) => ({
    onFocus: () => update({ activeField: field }),
    onBlur: () => update({ activeField: null })
  })

  return (
    <>
      <header>
        <h1>{invoice.id}</h1>
        <PeopleHere state={presence} />
      </header>
      <div className="sheet">
        <article ref={sheet}>
          <h2 id="customer">{invoice.customer}</h2>
          <DueDate due={invoice.due} editor={editorOf("due")} {...editing("due")} />
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <span className="hidden">Select</span>
                </th>
                <th scope="col">Description</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map(({ id, description, amount }) => {
                const others = selectorsOf(presence.others, id)
                return (
                  <tr key={id} id={`line-${id}`} style={others[0] && colorOf(others[0])} data-taken={others.length > 0}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${description}`}
                        checked={selectedRows.includes(id)}
                        disabled={!me}
                        onChange={() => toggle(id)}
                      />
                    </td>
                    <td>
                      {description}
                      {others.length > 0 && <small> Selected by {others.map(nameOf).join(", ")}</small>}
                    </td>
                    <td>{money.format(amount)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p id="note">{invoice.note}</p>
        </article>
        <Highlights invoice={invoice} sheet={sheet} />
        <Pointers invoice={invoice} sheet={sheet} />
      </div>
      <Comment invoice={invoice} />
      <Server invoice={invoice} />
    </>
  )
}

const selectorsOf = (people: readonly Someone[], row: string) =>
  people.filter(({ metadata }) => metadata?.selectedRows?.includes(row))

interface DueDateProps {
  due: string
  editor: Someone | undefined
  onFocus: () => void
  onBlur: () => void
}

function DueDate({ due, editor, ...focus }: DueDateProps) {
  const [value, setValue] = useState(due)
  return (
    <p className="field" style={editor && colorOf(editor)} data-taken={editor !== undefined}>
      <label htmlFor="due">Due date</label>
      <input id="due" type="date" value={value} onChange={(event) => setValue(event.target.value)} {...focus} />
      {editor && <small>{nameOf(editor)} is editing this</small>}
    </p>
  )
}

interface OverlayProps {
  invoice: Invoice
  sheet: RefObject<HTMLElement | null>
}

/** Other people's cursors. Screen readers skip them, since where a mouse is says nothing on its own. */
function Pointers({ invoice, sheet }: OverlayProps) {
  const cursors = useCursors<InvoiceTypes>(subjectOf(invoice), sheet)
  return (
    <div className="overlay" aria-hidden="true">
      {cursors.map(({ person, x, y }) => (
        <span
          key={person.id}
          className="pointer"
          style={{ ...colorOf(person), transform: `translate(${x}px, ${y}px)` }}
          data-person={nameOf(person)}
        >
          <svg width="14" height="18" viewBox="0 0 14 18">
            <path d="M1 1v14l4-4h7z" />
          </svg>
          <small>{nameOf(person)}</small>
        </span>
      ))}
    </div>
  )
}

/** The words other people have selected, marked where they are and quoted below the invoice. */
function Highlights({ invoice, sheet }: OverlayProps) {
  const selections = useTextSelections<InvoiceTypes>(subjectOf(invoice), sheet)
  return (
    <>
      <div className="overlay" aria-hidden="true">
        {selections.flatMap(({ person, rects }) =>
          rects.map(({ x, y, width, height }) => (
            <span
              key={`${person.id} ${x} ${y}`}
              className="highlight"
              style={{ ...colorOf(person), left: x, top: y, width, height }}
            />
          ))
        )}
      </div>
      <ul className="quotes" aria-label="Selected text">
        {selections.map(({ person, text }) => (
          <li key={person.id} style={colorOf(person)}>
            {nameOf(person)} selected <q>{text}</q>
          </li>
        ))}
      </ul>
    </>
  )
}

function typingText(people: readonly Someone[]): string | null {
  const [first, second] = people
  if (!first) {
    return null
  }
  if (people.length > 2) {
    return `${people.length} people are typing…`
  }
  return second ? `${nameOf(first)} and ${nameOf(second)} are typing…` : `${nameOf(first)} is typing…`
}

function Comment({ invoice }: { invoice: Invoice }) {
  const { people, onInput, stop } = useTyping<InvoiceTypes>(subjectOf(invoice), "comment")
  return (
    <p className="comment">
      <label htmlFor="comment">Comment</label>
      <textarea id="comment" rows={3} onInput={onInput} onBlur={stop} />
      <output>{typingText(people)}</output>
    </p>
  )
}

/** What the app's own server can do with the room. */
function Server({ invoice }: { invoice: Invoice }) {
  const [list, close] = [useServerFn(listPeople), useServerFn(closeRoom)]
  const [answer, setAnswer] = useState<string | null>(null)
  const data = { invoiceId: invoice.id }
  const ask = async (question: () => Promise<string>) => {
    try {
      setAnswer(await question())
    } catch {
      setAnswer("The server couldn’t reach the room. Try again.")
    }
  }
  return (
    <section className="server" aria-label="On the server">
      <button
        type="button"
        onClick={() =>
          void ask(async () => {
            const ids = await list({ data })
            return ids.length > 0 ? `Signed in and here: ${ids.join(", ")}.` : "Nobody signed in is here."
          })
        }
      >
        Ask the server who’s here
      </button>
      <button
        type="button"
        onClick={() =>
          void ask(async () => {
            await close({ data })
            return "Every connection was closed. Pages that may join come back in a few seconds."
          })
        }
      >
        Close every connection
      </button>
      <output>{answer}</output>
    </section>
  )
}
