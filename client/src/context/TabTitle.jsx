import { createContext, useContext, useLayoutEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

const sections = {
  '': 'Chat', chat: 'Chat', teams: 'Teams', meetings: 'Meetings',
  calendar: 'Calendar', files: 'Files', activity: 'Activity', settings: 'Settings',
  search: 'Search', admin: 'Admin', login: 'Sign in', register: 'Create account',
  forgot: 'Forgot password', reset: 'Reset password',
}
const Detail = createContext(null)
const Unread = createContext(null)

export function TabTitleProvider({ children }) {
  const { pathname } = useLocation()
  const [detail, setDetail] = useState(null)
  const [total, setTotal] = useState(0)
  const section = pathname.split('/')[1].toLowerCase()
  const label = detail?.path === pathname ? detail.label : Object.hasOwn(sections, section) && sections[section]
  const count = ['login', 'register', 'forgot', 'reset'].includes(section) ? 0 : total
  const title = (count > 0 ? '(' + count + ') ' : '') + (label ? label + ' | Relay' : 'Relay')
  useLayoutEffect(() => { document.title = title }, [title])

  return <Unread.Provider value={setTotal}><Detail.Provider value={setDetail}>{children}</Detail.Provider></Unread.Provider>
}

export function useTitleUnread(total) {
  const setTotal = useContext(Unread)
  useLayoutEffect(() => {
    setTotal(total)
    return () => setTotal(0)
  }, [setTotal, total])
}

export function useDetailTitle(name, kind) {
  const { pathname } = useLocation()
  const setDetail = useContext(Detail)
  useLayoutEffect(() => {
    let text = typeof name === 'string' ? name.trim().replace(/(?:\s*\|\s*Relay)+$/i, '').trim() : ''
    if (kind === 'Channel') text = text.replace(/^#+\s*/, '')
    if (!text || /^(?:undefined|null|[a-f\d]{24})$/i.test(text)) return
    const label = (kind === 'Channel' ? '#' : '') + text + ' \u00b7 ' + kind
    setDetail({ path: pathname, label })
    return () => setDetail(null)
  }, [pathname, name, kind, setDetail])
}
