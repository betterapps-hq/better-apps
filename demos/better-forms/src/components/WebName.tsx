import { Fragment } from "react"

/** A domain or address in full. A long one breaks after a dot or before a slash, rather than inside a word. */
export function WebName({ children }: { children: string }) {
  return children.split(/(?<=\.)|(?=\/)/).map((part, at) => (
    <Fragment key={at}>
      {at > 0 && <wbr />}
      {part}
    </Fragment>
  ))
}
