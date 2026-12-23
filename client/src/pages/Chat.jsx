import { useDetailTitle } from '../context/TabTitle.jsx'
import { reduceMotion } from '../services/devicePreferences.js'
import { GlassPopover } from '../components/GlassPopover.jsx'
import { useDecision } from '../context/overlays.jsx'
import { SidebarHeader } from '../components/SidebarHeader.jsx'
import { MenuDetails } from '../components/MenuDetails.jsx'
import { MessageReactions } from '../components/MessageReactions.jsx'
import { BubblePriorityTag, PrioritySelect } from '../components/MessagePriority.jsx'
import { useDismissibleMenu } from '../hooks/useDismissibleMenu.js'
import { GroupDetails, MessageReceipts, Panel } from '../components/ConversationDetails.jsx'
import { MessageActions } from '../components/MessageActions.jsx'
import { KlipyMessage, KlipyPicker } from '../components/Klipy.jsx'
import { readDraft, useMentions } from '../hooks/useMentions.js'
import { UnreadBadge } from '../components/UnreadBadge.jsx'
import { LastSeen } from '../components/LastSeen.jsx'
import { RichMessage } from '../components/RichMessage.jsx'
import { VoiceButton } from '../components/VoiceButton.jsx'
import { ChatMenu, ConversationPreferences } from '../components/ChatMenu.jsx'
import { attachmentLimit, ClipboardImage, isPastedImage, useImagePaste } from '../components/ClipboardImage.jsx'
import { FileItem } from '../components/FileItem.jsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowDown, ArrowLeft, Bold, Code, Copy, Ellipsis, Flag, Forward, Hash, ImagePlus, Info, Italic, MessageCirclePlus, MessagesSquare, Paperclip, Pencil, Phone, Pin, PinOff, Reply, Search, Send, Smile, Trash2, Video, X } from 'lucide-react'
import { api } from '../services/api.js'
import { registerKlipyShare } from '../services/klipy.js'
import { useLoad } from '../hooks/useLoad.js'
import { useFeedback } from '../context/feedback.jsx'
import { useEvent, usePresence, useSocket } from '../context/realtime.jsx'
import { Avatar } from '../components/Avatar.jsx'
import { Empty, LoadState } from '../components/States.jsx'
import { People } from '../components/People.jsx'

const emojis = ['👍', '❤️', '😂', '🎉', '👀']
const reactions = [...emojis, '\u{1f525}', '\u{1f64c}', '\u{1f622}', '\u{1f44f}']
function containsPoint(row, x, y) {
  const { left, top, right, bottom } = row.getBoundingClientRect()
  return x >= left && x < right && y >= top && y < bottom
}
const dateKey = (value) => new Date(value).toDateString()
const dateLabel = (value) => {
  const today = new Date()
  if (dateKey(value) === dateKey(today)) return 'Today'
  today.setDate(today.getDate() - 1)
  return dateKey(value) === dateKey(today) ? 'Yesterday' : new Date(value).toLocaleDateString(undefined, { dateStyle: 'long' })
}
const time = (value) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
export const conversationTitle = (conversation, user) => conversation.title || conversation.members.filter((member) => member?._id !== user).map((member) => member?.name).join(', ') || 'Conversation'

const desktopHeader = () => window.matchMedia('(min-width: 701px)')
function subscribeToDesktopHeader(change) {
  const media = desktopHeader()
  media.addEventListener('change', change)
  return () => media.removeEventListener('change', change)
}

export function Chat() {
  const { conversationId } = useParams()
  const user = useSelector((state) => state.account.user)
  const navigate = useNavigate()
  const act = useFeedback()
  const [view, setView] = useState('active')
  const conversations = useLoad('/conversations?view=' + view)
  const detail = useLoad(conversationId ? '/conversations/' + conversationId : null)
  const [creating, setCreating] = useState(false)
  const [members, setMembers] = useState([])
  const [search, setSearch] = useState('')
  const scrollList = useRef(null)
  useLayoutEffect(() => {
    scrollList.current.scrollTop = 0
  }, [creating, search, view])
  const list = conversations.data || []
  const summary = list.find((item) => item._id === conversationId)
  const current = detail.data ? { ...summary, ...detail.data, unread: summary?.unread } : summary
  const kind = current?.kind === 'direct' ? 'Chat' : current?.kind === 'group' ? 'Group' : 'Channel'
  const name = kind === 'Chat' ? current.members?.find(member => member?._id !== user.id)?.name : current?.title
  useDetailTitle(conversationId && !detail.error ? name : null, kind)
  useEvent('profile:changed', changed => {
    if (current?.members?.some(member => member?._id === changed)) detail.scheduleReload()
    if (list.some(chat => chat.members?.some(member => member?._id === changed))) conversations.scheduleReload()
  })
  const partnerId = current?.kind === 'direct' && current.members.find((member) => member?._id !== user.id)?._id
  const matched = list.filter((item) => conversationTitle(item, user.id).toLowerCase().includes(search.trim().toLowerCase()))
  useEvent('conversation', (event) => {
    conversations.reload()
    detail.reload()
    if (event.id === conversationId && (event.removed || event.clearedAt)) navigate('/')
  })
  useEvent('team', (event) => {
    conversations.reload()
    if (detail.data?.team?._id === event.id) detail.reload()
  })
  useEvent('message', conversations.scheduleReload)
  useEvent('read', (event) => {
    if (event.user === user.id) conversations.scheduleReload()
    if (event.id === conversationId) detail.scheduleReload()
  })
  useEvent('presence', (event) => {
    if (!event.online && event.user === partnerId) detail.scheduleReload()
  })

  return <div className={'inbox' + (conversationId ? ' inbox-selected' : '')}>
    <aside className="inbox-list">
      <SidebarHeader search={search} setSearch={setSearch} view={view} setView={setView}
        toggleCreate={() => setCreating(!creating)} />
      <div className="conversation-list" ref={scrollList}>
        {creating && <GlassPopover as="form" aria-label="New conversation" trigger=".sidebar-heading [aria-label='New conversation']"
          dismiss={() => setCreating(false)} className="stack card" onSubmit={async (event) => {
          event.preventDefault()
          const title = new FormData(event.currentTarget).get('title').trim()
          const response = await act(() => api.post('/conversations', { title: title || undefined, members }))
          if (!response) return
          setView('active')
          setCreating(false)
          setMembers([])
          conversations.reload()
          navigate('/chat/' + response.data._id)
        }}>
          <label>Group name <input name="title" maxLength={100} placeholder="Optional for direct messages" /></label>
          <People selected={members} onChange={setMembers} />
          <button className="primary" disabled={!members.length}>Start conversation</button>
        </GlassPopover>}
        <LoadState result={conversations} />
        {matched.map((item) => <div className={item.unread ? "chat-row unread-chat" : "chat-row"} key={item._id}><Link aria-current={item._id === conversationId ? 'page' : undefined} to={'/chat/' + item._id}>
          {item.kind === 'channel' || item.kind === 'independent' && !item.avatar ? <Hash size={19} />
            : ['group', 'independent'].includes(item.kind) ? <Avatar user={{ _id: item._id, avatar: item.avatar, name: item.title }} />
            : <Avatar user={item.members.find((member) => member?._id !== user.id)} presence={item.kind === 'direct'} />}
          <span className="conversation-copy"><span>{conversationTitle(item, user.id)}</span>
            {item.latest && <small>{item.latest.body ? item.latest.body.replace(/@\{([a-f\d]{24}|all)\}/gi, (_, token) => token.toLowerCase() === 'all' ? '@all' : '@member') : item.latest.klipyId ? 'GIF' : 'Attachment'}</small>}</span>
          {item.latest && <time dateTime={item.latest.createdAt}>{new Date(item.latest.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</time>}{item.pinned && <Pin size={14} aria-label="Pinned chat" />}<UnreadBadge className="pill chat-unread-count" aria-label={item.unread + ' unread'} count={item.unread} />
        </Link><ChatMenu conversation={item} reload={conversations.reload}
          onMembers={item.kind === 'group' ? () => navigate('/chat/' + item._id, { state: { members: true } }) : undefined} /></div>)}
        {!conversations.loading && !matched.length && <p className="muted">{search ? 'No matching conversations' : view === 'archived' ? 'No archived conversations' : view === 'pinned' ? 'No pinned conversations' : 'No conversations yet'}</p>}
      </div>
    </aside>
    {conversationId ? <Thread key={conversationId} id={conversationId} current={current} user={user} refresh={() => { conversations.reload(); detail.reload() }} />
      : <div className="thread-welcome"><MessagesSquare size={40} /><Empty title="Your conversations">Select a conversation or start a new one.</Empty>
        <button className="primary" onClick={() => setCreating(true)}><MessageCirclePlus size={18} /> New conversation</button></div>}
  </div>
}

function ChannelTeamMembers({ team, close }) {
  const roster = useLoad('/teams/' + team._id + '/members')
  useEvent('team', (event) => { if (event.id === team._id) roster.reload() })
  return <Panel title={team.name + ' members'} close={close}>
    <LoadState result={roster} />
    <ul className="conversation-roster">{roster.data?.filter((member) => member.user).map(({ user, role }) =>
      <li key={user._id} className="line"><Avatar user={user} /><span className="roster-name"><strong>{user.name}</strong>
        <small className="muted">{role[0].toUpperCase() + role.slice(1)}</small></span></li>)}</ul>
  </Panel>
}

function Thread({ id, current, user, refresh }) {
  const ask = useDecision()
  const result = useLoad('/conversations/' + id + '/messages')
  const policy = useLoad('/retention').data
  const [now, setNow] = useState(Date.now)
  const cutoff = Math.max(policy?.enabled ? now - policy.hours * 3_600_000 : 0, Date.parse(current?.clearedAt) || 0)
  useEffect(() => {
    if (!policy?.enabled) return
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [policy?.enabled])
  useEvent('retention', () => setNow(Date.now()))
  const act = useFeedback()
  const navigate = useNavigate()
  const socket = useSocket()
  const scroller = useRef(null)
  const read = useRef(null)
  const editor = useRef(null)
  const gifButton = useRef(null)
  const [gifOpen, setGifOpen] = useState(false)
  const gifsEnabled = Boolean(import.meta.env.VITE_KLIPY_API_KEY)
  const uploaded = useRef(new WeakMap())
  const [older, setOlder] = useState([])
  const [more, setMore] = useState(null)
  const [body, setBody] = useState('')
  const [edit, setEdit] = useState(null)
  const mentions = useMentions(body, setBody, current?.members || [], user.id, editor, Boolean(current?.canMentionAll && !edit))
  const mentionPopup = useRef(null)
  useDismissibleMenu({ open: mentions.matches.length > 0, trigger: editor, panel: mentionPopup, dismiss: mentions.close })
  const [atBottom, setAtBottom] = useState(true)
  const [firstUnread, setFirstUnread] = useState(null)
  const initialRead = useRef(false)
  const [sending, setSending] = useState(false)
  const [files, setFiles] = useState([])
  const [dragging, setDragging] = useState(false)
  const location = useLocation()
  const [information, setInformation] = useState(Boolean(location.state?.members))
  const [receipt, setReceipt] = useState(null)
  const [dismissedReactions, setDismissedReactions] = useState(() => new Map())
  useLayoutEffect(() => {
    if (!dismissedReactions.size) return
    function trackPointer({ pointerType, clientX, clientY }) {
      if (pointerType !== 'mouse') return
      const next = new Map(dismissedReactions)
      for (const [id, { row, x, y, startedOutside }] of dismissedReactions) {
        if (!row?.isConnected || ((x !== clientX || y !== clientY) &&
          (startedOutside || !containsPoint(row, clientX, clientY)))) next.delete(id)
      }
      if (next.size !== dismissedReactions.size) setDismissedReactions(next)
    }
    // Closing a picker can change hit testing without the pointer moving.
    document.addEventListener('pointermove', trackPointer, true)
    return () => document.removeEventListener('pointermove', trackPointer, true)
  }, [dismissedReactions])
  useEffect(() => {
    if (location.state?.members) setInformation(true)
  }, [location.key, location.state])
  const group = current?.kind === 'group'
  const viewMembers = group ? () => setInformation(true) : undefined
  const clear = () => navigate('/')
  const [forwarding, setForwarding] = useState(null)
  const destinations = useLoad(forwarding ? '/conversations' : null)
  const addFiles = (items) => setFiles((selected) => [...selected, ...items].slice(0, attachmentLimit))
  const paste = useImagePaste(files, addFiles, edit || sending)
  const removeFile = file => setFiles(items => items.filter(item => item !== file))
  function insert(prefix, suffix = '') {
    const start = editor.current.selectionStart
    const end = editor.current.selectionEnd
    const value = (body.slice(0, start) + prefix + body.slice(start, end) + suffix + body.slice(end)).slice(0, 4000)
    mentions.change(value, start + prefix.length, false)
    editor.current.focus()
    requestAnimationFrame(() => editor.current?.setSelectionRange(start + prefix.length, end + prefix.length))
  }
  const [reply, setReply] = useState(null)
  const [typing, setTyping] = useState({})
  const typingTimers = useRef(new Map())
  const typingSent = useRef(0)
  const arrivals = useRef(new Set())
  const [priority, setPriority] = useState('normal')
  const [pinnedOnly, setPinnedOnly] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [term, setTerm] = useState('')
  const searchResults = useLoad(searchOpen && term ? '/conversations/' + id + '/search?q=' + encodeURIComponent(term) : null)
  const recent = result.data?.messages
  const messages = useMemo(() => [...new Map([...older, ...(recent || [])].filter((message) => !message.deletedAt && Date.parse(message.createdAt) > cutoff).map((message) => [message._id, message])).values()], [older, recent, cutoff])
  const byId = useMemo(() => new Map(messages.map((message) => [message._id, message])), [messages])
  const last = messages.at(-1)?._id
  const title = current ? conversationTitle(current, user.id) : 'Conversation'
  const team = current?.kind === 'channel' ? current.team : null
  const independent = current?.kind === 'independent'
  const channel = Boolean(team || independent)
  const calls = useLoad(channel ? '/meetings?conversation=' + id : null)
  const channelCall = calls.data?.[0]
  const [teamRoster, showTeamRoster] = useState(false)
  useEvent('meeting', (event) => {
    if (channel && (event.conversation === id || event.id === channelCall?._id)) calls.reload()
  })
  useEffect(() => {
    if (!channelCall) return
    const timeout = setTimeout(calls.reload, Math.max(100, Date.parse(channelCall.endsAt) - Date.now() + 100))
    return () => clearTimeout(timeout)
  }, [channelCall, calls.reload])
  const partner = current?.kind === 'direct' && current.members.find((member) => member?._id !== user.id)
  const desktop = useSyncExternalStore(subscribeToDesktopHeader, () => desktopHeader().matches)
  const headerProfile = group || independent ? { _id: current._id, avatar: current.avatar, name: title } : partner && {
    ...partner, avatar: partner.avatar || '/auth/avatars/' + encodeURIComponent(partner._id),
  }
  const online = usePresence(partner?._id)
  const typists = [...new Set(Object.values(typing))]
  const typingNames = typists.map((id) => current?.members.find((member) => member?._id === id)?.name || 'Someone')
  const typingLabel = partner ? 'Typing...' : typingNames.length === 1 ? typingNames[0] + ' is typing...' :
    new Intl.ListFormat('en').format(typingNames.slice(0, 2)) +
    (typingNames.length > 2 ? ' and ' + (typingNames.length - 2) + ' more' : '') + ' are typing...'

  function clearTyping(source) {
    clearTimeout(typingTimers.current.get(source))
    typingTimers.current.delete(source)
    setTyping((previous) => {
      if (!Object.hasOwn(previous, source)) return previous
      const next = { ...previous }
      delete next[source]
      return next
    })
  }

  useEvent('message', (payload) => {
    if (payload.id !== id) return
    if (payload.message && !byId.has(payload.message)) markArrival(payload.message)
    result.reload()
    if (payload.author) for (const [source, member] of Object.entries(typing)) if (member === payload.author) clearTyping(source)
  })
  useEvent('typing', (payload) => {
    if (payload.id !== id || payload.user === user.id) return
    const source = payload.source || payload.user
    clearTimeout(typingTimers.current.get(source))
    if (payload.active === false) return clearTyping(source)
    setTyping((previous) => previous[source] === payload.user ? previous : { ...previous, [source]: payload.user })
    typingTimers.current.set(source, setTimeout(() => clearTyping(source), 2500))
  })
  useEvent('disconnect', () => {
    for (const timer of typingTimers.current.values()) clearTimeout(timer)
    typingTimers.current.clear()
    setTyping({})
    typingSent.current = 0
  })
  useEffect(() => () => {
    for (const timer of typingTimers.current.values()) clearTimeout(timer)
    typingTimers.current.clear()
    if (socket?.connected && typingSent.current) socket.emit('typing:stop')
  }, [socket])

  function sendTyping(value) {
    if (!socket?.connected) return
    if (!value.trim()) {
      if (typingSent.current) socket.emit('typing:stop')
      typingSent.current = 0
    } else if (Date.now() - typingSent.current >= 750) {
      typingSent.current = Date.now()
      socket.volatile.emit('typing', id)
    }
  }

  function markArrival(messageId) {
    if (arrivals.current.size >= 50) arrivals.current.delete(arrivals.current.values().next().value)
    arrivals.current.add(messageId)
  }

  useLayoutEffect(() => {
    if (!arrivals.current.size) return
    for (const message of messages) {
      if (!arrivals.current.delete(message._id)) continue
      const element = scroller.current?.querySelector('[data-message-id="' + message._id + '"]')
      if (!element || reduceMotion()) continue
      element.animate([
        { opacity: 0, transform: 'translateY(6px) scale(.97)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' },
      ], { duration: 240, easing: 'cubic-bezier(.2,.7,.3,1)' })
    }
  }, [messages])

  const readAt = current?.reads?.[user.id]
  const lastAt = messages.at(-1)?.createdAt
  const conversationReady = Boolean(current)
  useEffect(() => {
    const input = editor.current
    if (!input) return
    const resize = () => {
      input.style.height = 'auto'
      input.style.height = input.scrollHeight + 'px'
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [body])

  const [readingWindow, setReadingWindow] = useState(() => document.visibilityState === 'visible' && document.hasFocus())
  useEffect(() => {
    const update = () => setReadingWindow(document.visibilityState === 'visible' && document.hasFocus())
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
    }
  }, [])

  useEffect(() => {
    if (!current || !recent || initialRead.current) return
    initialRead.current = true
    setFirstUnread(recent.find((message) => !message.deletedAt && message.author?._id !== user.id &&
      (!readAt || message.createdAt > readAt))?._id)
  }, [current, readAt, recent, user.id])

  const showTyping = typingNames.length > 0 && !pinnedOnly && !searchOpen
  useLayoutEffect(() => {
    if ((last || showTyping) && atBottom && !pinnedOnly && !searchOpen) {
      scroller.current.scrollTop = scroller.current.scrollHeight
    }
  }, [atBottom, last, pinnedOnly, searchOpen, showTyping])

  const [located, setLocated] = useState(null)
  const target = location.state?.notificationMessage ?? new URLSearchParams(location.search).get('message')
  const locating = /^[a-f\d]{24}$/i.test(target) && located !== location.key
  const first = messages[0]?._id
  const hasOlder = more ?? result.data?.more
  const found = byId.has(target)
  useEffect(() => {
    if (!locating || !conversationReady || !recent) return
    if (pinnedOnly || searchOpen) {
      setPinnedOnly(false)
      setSearchOpen(false)
      return
    }
    // History uses descending ObjectId cursors and already enforces retention.
    if (!found && first && target < first && hasOlder) {
      const controller = new AbortController()
      api.get('/conversations/' + id + '/messages?before=' + first, { signal: controller.signal })
        .then(({ data }) => {
          if (controller.signal.aborted) return
          setOlder(items => [...data.messages, ...items])
          setMore(data.more)
        }).catch(() => {
          if (!controller.signal.aborted) setLocated(location.key)
        })
      return () => controller.abort()
    }
    setLocated(location.key)
    const node = scroller.current?.querySelector('[data-message-id="' + target + '"]')
    if (!node) {
      void act(async () => true, 'This message is no longer available.')
      return
    }
    node.scrollIntoView({ block: target === last ? 'nearest' : 'center' })
    const panel = scroller.current
    setAtBottom(panel.scrollHeight - panel.scrollTop - panel.clientHeight < 48)
    if (!reduceMotion()) node.animate([{ outline: '2px solid currentColor' }, { outline: '2px solid transparent' }], 1800)
  }, [act, locating, conversationReady, recent, pinnedOnly, searchOpen, found, first, target, hasOlder, id, location.key, last])

  useEffect(() => {
    if (locating || !last || !conversationReady || (readAt && lastAt && Date.parse(readAt) >= Date.parse(lastAt)) ||
      !atBottom || !readingWindow || pinnedOnly || searchOpen ||
      read.current === last || !document.hasFocus() || document.visibilityState !== 'visible') return
    const controller = new AbortController()
    api.put('/conversations/' + id + '/read', { message: last }, { signal: controller.signal })
      .then(() => { read.current = last }).catch(() => {})
    return () => controller.abort()
  }, [locating, id, last, lastAt, readAt, conversationReady, atBottom, readingWindow, pinnedOnly, searchOpen, result.version])

  async function modify(message, fields) {
    const response = await act(() => api.patch('/conversations/' + id + '/messages/' + message._id, fields))
    if (!response) return false
    setOlder((items) => items.map((item) => item._id === message._id ? response.data : item))
    result.reload()
  }

  async function submit(event) {
    event.preventDefault()
    if (sending || paste.reading || (!body.trim() && (!files.length || edit))) return
    const wireBody = mentions.serialize()
    if (wireBody.length > 4000) {
      await act(() => Promise.reject(new Error("Shorten the message before sending.")))
      return
    }
    sendTyping('')
    setSending(true)
    try {
      if (edit) {
        if (await modify(edit, { body: wireBody }) === false) return
      } else {
        const sent = await act(async () => {
          const attachments = []
          for (const file of files) {
            const existing = uploaded.current.get(file)
            if (existing) {
              attachments.push(existing)
              continue
            }
            const form = new FormData()
            form.append('file', file)
            const { data } = await api.post('/files/' + id, form)
            uploaded.current.set(file, data._id)
            attachments.push(data._id)
          }
          return api.post('/conversations/' + id + '/messages', { body: wireBody, replyTo: reply?._id, priority, attachments })
        })
        if (!sent) return
        if (sent.data?._id && !byId.has(sent.data._id)) markArrival(sent.data._id)
        setFiles([])
      }
      mentions.load('')
      setReply(null)
      setEdit(null)
      setPriority('normal')
      result.reload()
    } finally {
      setSending(false)
    }
  }

  async function sendGif(klipyId, query) {
    if (sending || edit) return
    setSending(true)
    try {
      const sent = await act(() => api.post('/conversations/' + id + '/messages', { klipyId, replyTo: reply?._id, priority }))
      if (!sent) return
      setGifOpen(false)
      gifButton.current?.focus({ preventScroll: true })
      setReply(null)
      setPriority('normal')
      result.reload()
      void registerKlipyShare(klipyId, query).catch(() => {})
    } finally {
      setSending(false)
    }
  }

  async function call(video) {
    const response = await act(() => api.post('/meetings', { title, video, conversation: id }))
    if (response) navigate('/meetings/' + response.data._id)
  }

  function fromMenu(event, action) {
    const menu = event.currentTarget.closest('details')
    menu.open = false
    menu.querySelector('summary')?.focus()
    action()
  }

  return <section className="thread">
    {team && teamRoster && <ChannelTeamMembers team={team} close={() => showTeamRoster(false)} />}
    {independent && teamRoster && <Panel title={title + ' members'} close={() => showTeamRoster(false)}>
      <ul className="conversation-roster">{current.members.filter(Boolean).map((person) =>
        <li key={person._id} className="line"><Avatar user={person} /><span className="roster-name"><strong>{person.name}</strong>
          <small className="muted">{person._id === current.creator ? 'Owner' : 'Member'}</small></span></li>)}</ul>
    </Panel>}
    {receipt && <MessageReceipts conversation={id} message={receipt} close={() => setReceipt(null)} />}
    {information && group && <GroupDetails group={current} user={user} close={() => setInformation(false)} reload={refresh} />}
    <header className="thread-header line split">
      <div className="thread-identity">
        <Link className="back-list" aria-label={channel ? 'Back to channels' : 'All conversations'} to={team ? '/teams/' + team._id : independent ? '/teams#your-channels' : '/'}><ArrowLeft size={20} /></Link>
        {desktop ? headerProfile && <span className="desktop-thread-avatar"><Avatar user={headerProfile} refresh={Boolean(partner)} /></span>
          : (independent || partner) && <span className="thread-avatar"><Avatar user={independent ? headerProfile : partner} /></span>}
        <div className="thread-name">
        {team && <Link className="channel-team-link" to={'/teams/' + team._id}>{team.name}</Link>}
        {independent && <Link className="channel-team-link" to="/teams#your-channels">Your Channels</Link>}
        <h2>{group ? <button className="group-title" type="button" onClick={viewMembers}>{title}</button> : title}</h2>
        {team && <button type="button" className="group-count muted" onClick={() => showTeamRoster(true)}>
          {team.memberCount} {team.memberCount === 1 ? 'member' : 'members'}</button>}
        {independent && <button type="button" className="group-count muted" onClick={() => showTeamRoster(true)}>
          {current.members.length} {current.members.length === 1 ? 'member' : 'members'}</button>}
        {group && <button type="button" className="group-count muted" onClick={viewMembers}>{current.members.filter(Boolean).length} members</button>}
        {partner && online === true && <p className="muted chat-presence" role="status" title={partner.status}>
          <span aria-hidden="true" data-status={partner.status} className="presence-dot online" />
          <span className="chat-presence-text">Online
            {partner.status !== 'Available' && ' · ' + partner.status}
            {partner.workLocation && ' · ' + partner.workLocation}
            {partner.statusMessage && ' · ' + partner.statusMessage}
          </span>
        </p>}
        {partner && online === false && partner.lastSeenAt && <LastSeen at={partner.lastSeenAt} location={partner.workLocation} />}
        {partner && online !== true && (!partner.lastSeenAt || online === null) && partner.workLocation && <p className="muted chat-presence">{partner.workLocation}</p>}
        </div></div>
      <div className="line desktop-thread-actions">{channelCall && <Link className="channel-join" to={'/meetings/' + channelCall._id}>Join call</Link>}
      {current && [false, true].map((video) => <button key={String(video)} type="button" title={video ? 'Video call' : 'Audio call'} aria-label={video ? 'Video call' : 'Audio call'} onClick={() => call(video)}>{video ? <Video size={17} /> : <Phone size={17} />}</button>)}
      <button type="button" aria-pressed={searchOpen} aria-label="Search conversation" onClick={() => setSearchOpen(!searchOpen)}><Search size={18} /></button>{current && <ChatMenu conversation={current} reload={refresh} onMembers={viewMembers} onClear={clear} />}<button type="button" aria-pressed={pinnedOnly} onClick={() => setPinnedOnly(!pinnedOnly)}>{pinnedOnly ? 'All messages' : 'Pinned'}</button></div>
      <MenuDetails className="mobile-thread-menu">
        <summary aria-label="Conversation options"><Ellipsis size={22} /></summary>
        <div className="mobile-panel">
          {channelCall && <button type="button" onClick={(event) => fromMenu(event, () => navigate('/meetings/' + channelCall._id))}>Join call</button>}
          {current && <>
            <button type="button" onClick={(event) => fromMenu(event, () => call(false))}><Phone size={17} />Audio call</button>
            <button type="button" onClick={(event) => fromMenu(event, () => call(true))}><Video size={17} />Video call</button>
          </>}
          <button type="button" onClick={(event) => fromMenu(event, () => setSearchOpen(!searchOpen))}><Search size={17} />Search messages</button>
          <button type="button" onClick={(event) => fromMenu(event, () => setPinnedOnly(!pinnedOnly))}><Pin size={17} />{pinnedOnly ? 'All messages' : 'View pinned messages'}</button>
          {current && <>
            <button type="button" onClick={(event) => fromMenu(event, () => setInformation(!information))}><Info size={17} />Conversation information</button>
            <ConversationPreferences conversation={current} reload={refresh} onMembers={viewMembers} onClear={clear} />
          </>}
        </div>
      </MenuDetails>
    </header>
    <div className="message-list" ref={scroller} aria-label="Messages" onScroll={(event) => {
      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
      setAtBottom(scrollHeight - scrollTop - clientHeight < 48)
    }}>
      {policy?.enabled && <p className="retention-notice muted">Messages and attachments are automatically deleted after {policy.hours} hours.</p>}
      {information && !group && <GlassPopover className="card stack" trigger=".mobile-thread-menu summary"
        aria-label="Conversation information" dismiss={() => setInformation(false)}>
        <div className="line split"><strong>Conversation information</strong><button type="button" aria-label="Close information" onClick={() => setInformation(false)}><X size={16} /></button></div>
        <p>{current?.members.filter(Boolean).map((member) => member.name).join(', ')}</p>
      </GlassPopover>}
      {searchOpen && <GlassPopover className="card stack chat-search" aria-label="Find messages"
        trigger={desktop ? ".desktop-thread-actions [aria-label='Search conversation']" : '.mobile-thread-menu summary'} dismiss={() => setSearchOpen(false)}>
        <form role="search" className="line" onSubmit={(event) => {
          event.preventDefault()
          setTerm(new FormData(event.currentTarget).get('term').trim())
        }}><input name="term" type="search" aria-label="Find messages in this conversation" placeholder="Find messages" maxLength={100} /><button>Find</button></form>
        <LoadState result={searchResults} />
        {searchResults.data?.length === 0 && <p className="muted">No matching messages</p>}
        {searchResults.data?.map((message) => <article className="stack" key={message._id}><strong>{message.author?.name} · {time(message.createdAt)}</strong><p>{<RichMessage text={message.body} members={current?.members} />}</p></article>)}
      </GlassPopover>}
      <LoadState result={result} />
      {messages.length > 0 && (more ?? result.data?.more) && <button onClick={async () => {
        const response = await act(() => api.get('/conversations/' + id + '/messages?before=' + messages[0]._id))
        if (response) {
          const panel = scroller.current
          const height = panel.scrollHeight
          const top = panel.scrollTop
          setOlder([...response.data.messages, ...older])
          requestAnimationFrame(() => { panel.scrollTop = top + panel.scrollHeight - height })
          setMore(response.data.more)
        }
      }}>Load earlier messages</button>}
      {result.data && messages.length === 0 && <Empty title="No messages yet">Start the conversation below.</Empty>}
      {messages.filter((message) => !pinnedOnly || message.pinned).map((message, index, visible) => {
        const previous = visible[index - 1]
        const dayChanged = dateKey(previous?.createdAt) !== dateKey(message.createdAt)
        const marker = message.announcement ? 'announcement' : (message.priority || 'normal').replace('action_needed', 'action-needed')
        const grouped = previous && !message.editedAt && !message.pinned && marker === 'normal' && !message.forwarded && !dayChanged && previous.author?._id === message.author?._id &&
          Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 300000 && message._id !== firstUnread
        const original = byId.get(message.replyTo)
        const own = message.author?._id === user.id
        const reactionDismissed = dismissedReactions.has(message._id)
        const restoreReactionTools = () => {
          if (!reactionDismissed) return
          setDismissedReactions((current) => {
            const next = new Map(current)
            next.delete(message._id)
            return next
          })
        }
        const react = (emoji, row, event) => {
          const { clientX: x, clientY: y, detail } = event
          setDismissedReactions((current) => new Map(current).set(message._id, {
            row, x, y, startedOutside: Boolean(detail && row && !containsPoint(row, x, y)),
          }))
          row?.focus({ preventScroll: true })
          void modify(message, { emoji })
        }
        const showAuthor = !own && current?.kind !== 'direct'
        const receipts = (current?.receiptMarks || []).filter((date) => date >= message.createdAt).length
        const body = message.deletedAt ? 'Message deleted' : message.body
        const delivery = <span className="message-delivery">
          <time dateTime={message.createdAt} title={time(message.createdAt)}>{new Date(message.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</time>
          {own && !message.deletedAt && (receipts && current?.kind !== 'direct'
            ? <button className="receipt-control message-seen" type="button" onClick={() => setReceipt(message._id)}>Seen by {receipts}</button>
            : <span className={receipts ? 'message-seen' : undefined}>{receipts ? 'Seen' : 'Sent'}</span>)}
        </span>
        return <div key={message._id}>
          {dayChanged && <div className="thread-divider">{dateLabel(message.createdAt)}</div>}
          {message._id === firstUnread && <div className="thread-divider unread-divider">Unread messages</div>}
          <article data-message-id={message._id} className={'message ' + (own ? 'sent-message' : 'received-message') + (grouped ? ' grouped-message' : '')}
            tabIndex={-1} data-reaction-dismissed={reactionDismissed || undefined}
            onPointerDown={(event) => { if (event.pointerType !== 'mouse') restoreReactionTools() }}
            onFocus={(event) => {
              if (event.target.closest('.message-tools') && event.target.matches(':focus-visible')) restoreReactionTools()
            }}>
          {showAuthor && <div className="message-avatar">{!grouped && <Avatar user={message.author} />}</div>}
          <div className="message-main" data-priority={marker}>
            <BubblePriorityTag priority={marker} />
            <div className="line message-meta">{showAuthor && !grouped && <strong>{message.author?.name || 'Former member'}</strong>}
              {message.editedAt && <span>Edited</span>}{message.pinned && <span>Pinned</span>}{message.forwarded && <span>Forwarded</span>}</div>
            {message.replyTo && <blockquote>{original?.body ? <RichMessage text={original.body.slice(0, 120)} members={current?.members} /> : original?.klipyId ? 'GIF' : 'Earlier message'}</blockquote>}
            {body && <p className={message.deletedAt ? 'muted' : ''}><span><RichMessage text={body} members={current?.members} /></span>{delivery}</p>}
            {!message.deletedAt && message.klipyId && <KlipyMessage key={message.klipyId} id={message.klipyId} enabled={gifsEnabled} />}
            {!message.deletedAt && message.attachments.map((file) => file && <FileItem key={file._id} file={file} />)}
            {!body && <p className="message-delivery-only">{delivery}</p>}
            {!message.deletedAt && <>
              <MessageActions emojis={reactions} react={react} actions={[
                ['Reply', Reply, () => { setEdit(null); setReply(message); editor.current.focus() }],
                (message.body || message.klipyId) && ['Forward', Forward, () => setForwarding(message)],
                message.body && ['Copy message', Copy, () => void act(() => navigator.clipboard.writeText(readDraft(message.body, current?.members).body), 'Message copied')],
                [message.pinned ? 'Unpin' : 'Pin', message.pinned ? PinOff : Pin, () => modify(message, { pinned: !message.pinned })],
                message.author?._id === user.id && (message.body || !message.klipyId) && ['Edit', Pencil, () => { setEdit(message); setReply(null); mentions.load(message.body); editor.current.focus() }],
                message.author?._id === user.id && ['Delete', Trash2, async () => { if (await ask('Delete message?', 'This message will be removed from the conversation.', 'Delete', { danger: true })) void modify(message, { remove: true }) }],
                ['Report', Flag, async () => {
                  const reason = await ask('Report message', 'Why are you reporting this message?', 'Send report', { prompt: 'Reason' })
                  if (reason) void act(() => api.post('/reports', { message: message._id, reason }), 'Report sent')
                }],
              ]} />
            </>}
            {!message.deletedAt && <MessageReactions emojis={reactions} reactions={message.reactions}
              members={current?.members} user={user.id} react={react} />}
          </div>
        </article></div>
      })}
      {showTyping && <div className="typing-bubble" role="status">
        <i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" /><span className="sr-only">{typingLabel}</span>
      </div>}
    </div>
    {!atBottom && !pinnedOnly && <button className="jump-bottom" type="button" onClick={() => setAtBottom(true)}><ArrowDown size={16} /> Latest messages</button>}
    <form className={'composer stack' + (dragging ? ' dropping' : '')} onSubmit={submit}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return
        event.preventDefault()
        setDragging(false)
        if (!edit && !sending) addFiles([...event.dataTransfer.files])
      }}>
      {dragging && <p role="status">Drop files to attach them</p>}
      {forwarding && <div className="line">
        <label>Forward to<select defaultValue="" onChange={async (event) => {
          if (!event.target.value) return
          const target = event.target.value
          if (await act(() => api.post('/conversations/' + target + '/forward', { source: id, message: forwarding._id }), 'Message forwarded')) {
            if (forwarding.klipyId) void registerKlipyShare(forwarding.klipyId).catch(() => {})
            setForwarding(null)
          }
        }}><option value="" disabled>Choose conversation</option>
          {destinations.data?.map((item) => <option key={item._id} value={item._id}>{conversationTitle(item, user.id)}</option>)}
        </select></label><button type="button" onClick={() => setForwarding(null)}>Cancel forward</button>
      </div>}
      {(reply || edit) && <div className="line split"><span>{edit ? 'Editing message' : 'Replying to ' + (reply.author?.name || 'a message')}</span>
        <button type="button" onClick={() => { setReply(null); if (edit) mentions.load(''); setEdit(null) }}>Cancel</button></div>}
      <div className="composer-grid">
      <div className="composer-row">
        <div className="composer-editor">
          {mentions.matches.length > 0 && <div ref={mentionPopup} id="mention-options" className="mention-options" role="listbox" aria-label="People in this conversation">
            {mentions.matches.map((member, index) => <div id={'mention-option-' + index} role="option" aria-selected={index === mentions.active}
              key={member._id} onPointerDown={(event) => event.preventDefault()} onClick={() => mentions.select(member)}>
              {member._id === 'all' ? <strong>@all</strong> : <><Avatar user={member} />{member.name}</>}</div>)}
          </div>}
          <textarea ref={editor} onPaste={paste.onPaste} aria-label="Message" aria-keyshortcuts="Enter Shift+Enter" aria-autocomplete="list"
            aria-controls={mentions.matches.length ? 'mention-options' : undefined}
            aria-activedescendant={mentions.matches.length ? 'mention-option-' + mentions.active : undefined}
            onBlur={mentions.close} onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || mentions.handleKey(event)) return
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form.requestSubmit()
              }
            }} rows={1} value={body} maxLength={4000} placeholder="Write a message..." onChange={(event) => {
              mentions.change(event.target.value, event.target.selectionStart, !event.nativeEvent.isComposing)
              sendTyping(event.target.value)
            }} />
        </div>
        <button className="composer-send" aria-label={edit ? 'Save message' : 'Send message'} disabled={sending || paste.reading || (!body.trim() && (!files.length || Boolean(edit)))}><Send size={16} /></button>
      </div>
      <div className="composer-controls" role="group" aria-label="Composer tools">
        <button type="button" title="Bold" aria-label="Bold" onClick={() => insert('**', '**')}><Bold size={16} /></button>
        <button type="button" title="Italic" aria-label="Italic" onClick={() => insert('_', '_')}><Italic size={16} /></button>
        <button type="button" title="Code" aria-label="Code" onClick={() => insert(String.fromCharCode(96), String.fromCharCode(96))}><Code size={16} /></button>
        <MenuDetails className="emoji-picker"><summary title="Insert emoji" aria-label="Insert emoji"><Smile size={17} /></summary><div className="line">{reactions.map((emoji) =>
          <button key={emoji} type="button" aria-label={'Insert ' + emoji} onClick={(event) => { event.currentTarget.closest('details').open = false; insert(emoji) }}>{emoji}</button>)}</div></MenuDetails>
        {!edit && <VoiceButton onFile={(file) => addFiles([file])} disabled={sending || files.length >= attachmentLimit} />}
        {!edit && <MenuDetails className="attachment-picker">
          <summary title="Attachments" aria-label="Attachments"><Paperclip size={17} /></summary>
          <div>
            {[
              ['Attach files', Paperclip, 'image/png,image/jpeg,image/gif,image/webp,application/pdf,.docx,.xlsx,.pptx'],
              ['Upload images', ImagePlus, 'image/*'],
            ].map(([label, Icon, accept]) => <label key={label} className="attachment-control">
              <Icon size={16} />{label}
              <input type="file" multiple accept={accept} aria-label={label} disabled={sending || files.length >= attachmentLimit}
                onChange={(event) => {
                  addFiles([...event.target.files])
                  event.target.value = ''
                  event.currentTarget.closest('details').open = false
                }} />
            </label>)}
          </div>
        </MenuDetails>}
        {gifsEnabled && !edit && <button type="button" className="klipy-toggle" ref={gifButton}
          aria-label="Insert GIF" title="Insert GIF" aria-haspopup="dialog" aria-expanded={gifOpen}
          disabled={sending && !gifOpen} onClick={() => setGifOpen(!gifOpen)}>GIF</button>}
        {!edit && <PrioritySelect value={priority} change={setPriority} canAnnounce={current?.canAnnounce === true} disabled={sending} />}
      </div>
      {gifOpen && gifsEnabled && !edit && <KlipyPicker trigger={gifButton} dismiss={() => setGifOpen(false)} send={sendGif} sending={sending} />}
      </div>
      {!edit && files.length > 0 && <ul className="attachment-previews line">{files.map((file, index) =>
        <li className="line" key={index}>
          {isPastedImage(file) ? <ClipboardImage file={file} remove={() => removeFile(file)} /> : <Paperclip size={14} />}
          <span>{file.name}</span>
          <button type="button" aria-label={'Remove ' + file.name} disabled={sending}
            onClick={() => removeFile(file)}><X size={14} /></button></li>)}</ul>}
    </form>
  </section>
}
