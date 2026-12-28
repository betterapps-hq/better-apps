import { useEffect, useState } from "react"

/** An address for a file that's only in this browser, for as long as it shows. */
export function useObjectUrl(file: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file) {
      // oxlint-disable-next-line react/set-state-in-effect -- The address is made and given back with the file.
      setUrl(null)
      return undefined
    }
    const made = URL.createObjectURL(file)
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [file])
  return url
}
