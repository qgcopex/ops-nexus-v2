import { useCallback, useEffect, useState } from 'react'

// Run an async loader and keep its result, error and a reload function.
export function useLoad(fn, deps) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps)
  const reload = useCallback(async () => {
    setLoading(true)
    try { setData(await run()); setError('') } catch (e) { setError(e.message) }
    setLoading(false)
  }, [run])
  useEffect(() => { reload() }, [reload])
  return { data, error, loading, reload, setData }
}
