import { useCallback, useEffect, useState } from 'react'

type Stats = Record<string, unknown>

export function useStats(path: string) {
  const [data, setData] = useState<Stats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(path)
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
      setData((await res.json()) as Stats)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [path])

  // Load on mount only — refresh is manual (no background polling).
  useEffect(() => {
    void load()
  }, [load])

  return { data, error, loading, reload: load }
}
