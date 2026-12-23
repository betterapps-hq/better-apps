import { createGlide, useCursors, type Cursor, type Glide } from "@better-apps/presence/react"
import { useEffect, useId, useLayoutEffect, useRef, type RefObject } from "react"
import { subjectOf, type Invoice } from "./demo"
import { colorOf, nameOf, type InvoiceTypes } from "./people-here"

/**
 * Other people's cursors, over the whole page. Screen readers skip them, since where a mouse is says nothing on its own.
 * It goes beside `page` and not inside it, so a cursor that moves doesn't count as the page changing.
 */
export function Pointers({ invoice, page }: { invoice: Invoice; page: RefObject<HTMLElement | null> }) {
  const cursors = useCursors<InvoiceTypes>(subjectOf(invoice), page)
  return (
    <div className="overlay" aria-hidden="true">
      {cursors.map((cursor) => (
        <Pointer key={cursor.person.id} {...cursor} />
      ))}
    </div>
  )
}

function Pointer({ person, x, y, at, since }: Cursor<InvoiceTypes>) {
  const element = useRef<HTMLDivElement>(null)
  const glide = useRef<Glide>(null)
  const fill = useId()
  useLayoutEffect(() => {
    glide.current ??= createGlide((point) => {
      element.current?.style.setProperty("transform", `translate(${point.x}px, ${point.y}px)`)
    })
    glide.current.to({ x, y, at, since })
  }, [x, y, at, since])
  useEffect(
    () => () => {
      glide.current?.stop()
      glide.current = null
    },
    []
  )
  return (
    <div ref={element} className="pointer" style={colorOf(person)}>
      <svg width="22" height="22" viewBox="0 0 24 24">
        <linearGradient id={fill} x1="4" y1="4" x2="15" y2="18" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--person)" />
          <stop offset="1" stopColor="var(--person-end)" />
        </linearGradient>
        <path
          d="M5 3.2C3.9 2.8 2.8 3.9 3.2 5l5.6 14.4c.4 1.1 2 1 2.3-.1l1.5-5.4c.2-.6.7-1.1 1.3-1.3l5.4-1.5c1.1-.3 1.2-1.9.1-2.3z"
          fill={`url(#${fill})`}
        />
      </svg>
      <span>{nameOf(person).split(" ")[0]}</span>
    </div>
  )
}
