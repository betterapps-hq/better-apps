import { useViewer } from "../session/useViewer"

/** A form as a small picture in its own color. */
export function FormIcon({ color }: { color: string | null }) {
  const { organization } = useViewer()
  return (
    <svg className="form-icon" viewBox="0 0 28 32" aria-hidden="true">
      <path d="M6 6h22v26H6z" fill="var(--pink)" />
      <path d="M4 4h22v26H4z" fill="var(--yellow)" />
      <path d="M0 0h23v28H0z" fill="#ffffff" stroke="#dfe2e8" strokeWidth="0.5" />
      <path d="M0 0h23v9H0z" fill={color ?? organization.color} />
      <path d="M4 14.5h15M4 19h15M4 23.5h9" stroke="#a9b2c6" strokeWidth="1.75" />
    </svg>
  )
}
