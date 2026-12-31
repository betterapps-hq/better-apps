interface DoneWordsProps {
  title: string
  message?: string | undefined
  /** Whether the message is the page's main one, so it's as dark as the title. */
  isInk?: boolean
}

/** What a form says once there's nothing left to fill in. */
export function DoneWords({ title, message, isInk = false }: DoneWordsProps) {
  return (
    <div>
      <h2 tabIndex={-1}>{title}</h2>
      {message && <p className={`form-done-words ${isInk ? "is-ink" : ""}`}>{message}</p>}
    </div>
  )
}
