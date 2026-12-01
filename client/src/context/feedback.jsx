import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { errorText } from '../services/api.js'

const Feedback = createContext(null)
export const useFeedback = () => useContext(Feedback)

export function FeedbackProvider({ children }) {
  const [notice, setNotice] = useState(null)
  const notify = useCallback((message, error = false) => setNotice({ message, error }), [])
  const act = useCallback(async (task, success) => {
    try {
      const result = await task()
      if (success) notify(success)
      return result ?? true
    } catch (error) {
      notify(errorText(error), true)
      return null
    }
  }, [notify])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 4500)
    return () => clearTimeout(timer)
  }, [notice])

  return <Feedback.Provider value={act}>{children}{notice && <div className="toast" role={notice.error ? 'alert' : 'status'}>{notice.message}</div>}</Feedback.Provider>
}
