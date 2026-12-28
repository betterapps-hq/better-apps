import { useId } from "react"

/** Azure's logo in its own colors. The name is always beside it. */
export function AzureLogo() {
  // Each one on a page has gradients of its own, since a browser draws none from one that's hidden.
  const id = useId()
  const [dark, shade, light] = [`${id}-dark`, `${id}-shade`, `${id}-light`]
  return (
    <svg viewBox="11 18 234 221" className="service-logo" aria-hidden="true">
      <defs>
        <linearGradient id={dark} x1="114.39" y1="34.6" x2="42.49" y2="247.03" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#114a8b" />
          <stop offset="1" stopColor="#0669bc" />
        </linearGradient>
        <linearGradient id={shade} x1="136.86" y1="133.6" x2="120.22" y2="139.22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopOpacity="0.3" />
          <stop offset="0.07" stopOpacity="0.2" />
          <stop offset="0.32" stopOpacity="0.1" />
          <stop offset="0.62" stopOpacity="0.05" />
          <stop offset="1" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={light} x1="127.71" y1="28.41" x2="206.64" y2="238.69" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3ccbf4" />
          <stop offset="1" stopColor="#2892df" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${dark})`}
        d="M89.16 18.27H158.4L86.52 231.22a11.04 11.04 0 0 1-10.46 7.51H22.18a11.02 11.02 0 0 1-10.44-14.55L78.7 25.77a11.04 11.04 0 0 1 10.46-7.5Z"
      />
      <path
        fill="#0078d4"
        d="M189.77 161.1H79.98a5.08 5.08 0 0 0-3.47 8.8l70.55 65.85a11.09 11.09 0 0 0 7.57 2.98h62.17Z"
      />
      <path
        fill={`url(#${shade})`}
        d="M89.16 18.27a10.95 10.95 0 0 0-10.48 7.65L11.82 224.01a11.01 11.01 0 0 0 10.39 14.72h55.27a11.81 11.81 0 0 0 9.07-7.71l13.33-39.29 47.63 44.42a11.27 11.27 0 0 0 7.09 2.58h61.93l-27.16-77.63-79.19.02 48.47-142.85Z"
      />
      <path
        fill={`url(#${light})`}
        d="M177.59 25.76a11.02 11.02 0 0 0-10.44-7.49H89.98a11.02 11.02 0 0 1 10.45 7.49l66.97 198.42a11.02 11.02 0 0 1-10.45 14.55h77.17a11.02 11.02 0 0 0 10.44-14.55Z"
      />
    </svg>
  )
}
