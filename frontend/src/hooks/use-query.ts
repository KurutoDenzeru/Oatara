import { useCallback, useEffect, useRef, useState } from "react"

export interface QueryResult<T> {
  data: T | null
  error: string | null
  /** True until the first answer arrives. Later reloads keep the old data. */
  loading: boolean
  reload: () => void
  setData: (data: T) => void
}

/**
 * Run an async loader on mount and whenever `deps` change. `reload` and
 * `setData` keep local mutations from needing a full refetch.
 */
export function useQuery<T>(
  load: () => Promise<T>,
  deps: unknown[] = []
): QueryResult<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    let alive = true
    // A missing loader means a stale mock or binding drift. Surface it as
    // query error state instead of crashing the whole screen.
    if (typeof loadRef.current !== "function") {
      setError("loader unavailable")
      return () => {
        alive = false
      }
    }
    // The loader is the closure from the render that changed the deps; adding it
    // to the array would refetch on every render.
    loadRef.current().then(
      (result) => {
        if (alive) {
          setData(result)
          setError(null)
        }
      },
      (failure: unknown) => {
        if (alive) {
          setData(null)
          setError(String(failure))
        }
      }
    )
    return () => {
      alive = false
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies -- dynamic deps contract, see hook doc
  }, [nonce, ...deps])

  const reload = useCallback(() => setNonce((value) => value + 1), [])

  return {
    data,
    error,
    loading: data === null && error === null,
    reload,
    setData,
  }
}
