interface BrandMarkProps {
  /** Whether it's on the brand's blue, where its own blue sheet turns white. */
  isOnColor?: boolean
}

/** Better Forms' mark: a form with its yellow and pink copies. Its name or an organization's always stands beside it. */
export function BrandMark({ isOnColor = false }: BrandMarkProps) {
  return (
    <svg className="brand-mark" viewBox="0 0 34 34" aria-hidden="true">
      <rect x="10" y="9" width="22" height="24" rx="4.5" fill="var(--pink)" />
      <rect x="6" y="5" width="22" height="24" rx="4.5" fill="var(--yellow)" />
      <rect x="2" y="1" width="22" height="24" rx="4.5" fill={isOnColor ? "#ffffff" : "#2c51d2"} />
      <path
        d="M7.5 10h11M7.5 16h6.5"
        stroke={isOnColor ? "#2c51d2" : "#ffffff"}
        strokeWidth="2.75"
        strokeLinecap="round"
      />
    </svg>
  )
}
