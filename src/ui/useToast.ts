import { useCallback, useEffect, useRef, useState } from 'react'
import { live } from '../live/store'

// A sentence that says what just happened, for a few seconds.
export function useToast(): [string, (m: string) => void] {
  const [toast, setToast] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const say = useCallback((m: string) => {
    setToast(m)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(''), 4500)
  }, [])
  useEffect(() => { live.say = say; return () => { live.say = undefined; clearTimeout(timer.current) } }, [say])
  return [toast, say]
}
