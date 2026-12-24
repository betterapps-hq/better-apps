import { useEffect, useEffectEvent, useState } from "react"

interface Loaded<Value> {
  key: string
  value: Value | null
  hasFailed: boolean
}

/**
 * Loads something for a component that shows, such as a dialog's choices, and again whenever `key` changes. The last
 * answer stays until the next one is in.
 */
export function useLoaded<Value>(key: string, load: () => Promise<Value>) {
  const [loaded, setLoaded] = useState<Loaded<Value>>({ key: "", value: null, hasFailed: false })
  const run = useEffectEvent(load)
  useEffect(() => {
    let isCurrent = true
    run()
      .then((value) => isCurrent && setLoaded({ key, value, hasFailed: false }))
      .catch((error: unknown) => {
        console.error(error)
        return isCurrent && setLoaded({ key, value: null, hasFailed: true })
      })
    return () => {
      isCurrent = false
    }
  }, [key])
  return { value: loaded.value, hasFailed: loaded.hasFailed && loaded.key === key, isLoading: loaded.key !== key }
}
