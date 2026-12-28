import { encode } from "uqr"

interface QrCodeProps {
  /** The address it opens. */
  url: string
  /** The address as people write it, for whoever can't see the code. */
  address: string
  className?: string
}

/** A QR code that opens an address. It stays sharp at any size, on paper too. */
export function QrCode({ url, address, className = "" }: QrCodeProps) {
  const { data, size } = encode(url, { ecc: "M", border: 0 })
  const squares = data.flatMap((row, y) => row.flatMap((isDark, x) => (isDark ? [`M${x} ${y}h1v1h-1z`] : [])))
  return (
    <svg
      className={`qr-code ${className}`}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={`QR code that opens ${address}`}
    >
      <path d={squares.join("")} fill="currentColor" />
    </svg>
  )
}
