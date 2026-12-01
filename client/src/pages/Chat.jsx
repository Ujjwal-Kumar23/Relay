import { RichMessage } from '../components/RichMessage.jsx'
import { VoiceButton } from '../components/VoiceButton.jsx'
import { ChatMenu } from '../components/ChatMenu.jsx'
import { FileItem } from '../components/FileItem.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Hash, MessageCirclePlus, MessagesSquare, Pin, Plus, Search, Send } from 'lucide-react'
import { api } from '../services/api.js'
import { useLoad } from '../hooks/useLoad.js'
import { useFeedback } from '../context/feedback.jsx'
import { useEvent, useSocket } from '../context/realtime.jsx'
import { Avatar } from '../components/Avatar.jsx'
import { Empty, LoadState } from '../components/States.jsx'
import { People } from '../components/People.jsx'

const emojis = ['👍', '❤️', '😂', '🎉', '👀']
const time = (value) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
export const conversationTitle = (conversation, user) => conversation.title || conversation.members.filter((member) => member?._id !== user).map((member) => member?.name).join(', ') || 'Conversation'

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
  const list = conversations.data || []
  const current = list.find((item) => item._id === conversationId) || detail.data
  const matched = list.filter((item) => conversationTitle(item, user.id).toLowerCase().includes(search.trim().toLowerCase()))
  useEvent('connect', conversations.reload)
  useEvent('conversation', () => { conversations.reload(); detail.reload() })
  useEvent('team', conversations.reload)
  useEvent('message', conversations.reload)
  useEvent('read', conversations.reload)

  return <div className={'inbox' + (conversationId ? ' inbox-selected' : '')}>
    <aside className="inbox-list">
      <div className="line split"><h1>Chat</h1><button type="button" aria-label="New conversation" onClick={() => setCreating(!creating)}><Plus size={20} /></button></div>
      <input type="search" placeholder="Filter conversations" aria-label="Filter conversations" value={search} onChange={(event) => setSearch(event.target.value)} />
      <div className="chat-filters" aria-label="Conversation filters">
        {Object.entries({ active: 'Chats', pinned: 'Pinned', archived: 'Archived' }).map(([key, label]) =>
          <button key={key} aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>)}
      </div>
      {creating && <form className="stack card" onSubmit={async (event) => {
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
      </form>}
      <LoadState result={conversations} />
      <div className="conversation-list">
        {matched.map((item) => <div className="chat-row" key={item._id}><Link aria-current={item._id === conversationId ? 'page' : undefined} to={'/chat/' + item._id}>
          {item.kind === 'channel' ? <Hash size={19} /> : <Avatar user={item.members.find((member) => member?._id !== user.id)} />}
          <span>{conversationTitle(item, user.id)}</span>{item.pinned && <Pin size={14} aria-label="Pinned chat" />}{item.unread > 0 && <strong className="pill" aria-label={item.unread + ' unread'}>{item.unread}</strong>}
        </Link><ChatMenu conversation={item} reload={conversations.reload} /></div>)}
      </div>
      {!conversations.loading && !matched.length && <p className="muted">{search ? 'No matching conversations' : view === 'archived' ? 'No archived conversations' : view === 'pinned' ? 'No pinned conversations' : 'No conversations yet'}</p>}
    </aside>
    {conversationId ? <Thread key={conversationId} id={conversationId} current={current?.kind === 'channel' && detail.data ? { ...current, members: detail.data.members } : current} user={user} refresh={() => { conversations.reload(); detail.reload() }} />
      : <div className="thread-welcome"><MessagesSquare size={40} /><Empty title="Your conversations">Select a conversation or start a new one.</Empty>
        <button className="primary" onClick={() => setCreating(true)}><MessageCirclePlus size={18} /> New conversation</button></div>}
  </div>
}

function Thread({ id, current, user, refresh }) {
  const result = useLoad('/conversations/' + id + '/messages')
  const act = useFeedback()
  const navigate = useNavigate()
  const socket = useSocket()
  const scroller = useRef(null)
  const read = useRef(null)
  const editor = useRef(null)
  const uploaded = useRef(new WeakMap())
  const [older, setOlder] = useState([])
  const [more, setMore] = useState(null)
  const [body, setBody] = useState('')
  const [files, setFiles] = useState([])
  const [dragging, setDragging] = useState(false)
  const [forwarding, setForwarding] = useState(null)
  const destinations = useLoad(forwarding ? '/conversations' : null)
  const addFiles = (items) => setFiles((selected) => [...selected, ...items].slice(0, 5))
  function insert(prefix, suffix = '') {
    const start = editor.current.selectionStart
    const end = editor.current.selectionEnd
    const value = (body.slice(0, start) + prefix + body.slice(start, end) + suffix + body.slice(end)).slice(0, 4000)
    setBody(value)
    editor.current.focus()
    requestAnimationFrame(() => editor.current?.setSelectionRange(start + prefix.length, end + prefix.length))
  }
  const [sending, setSending] = useState(false)
  const [reply, setReply] = useState(null)
  const [edit, setEdit] = useState(null)
  const [typing, setTyping] = useState(null)
  const [presence, setPresence] = useState({})
  const [announcement, setAnnouncement] = useState(false)
  const [pinnedOnly, setPinnedOnly] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [term, setTerm] = useState('')
  const searchResults = useLoad(searchOpen && term ? '/conversations/' + id + '/search?q=' + encodeURIComponent(term) : null)
  const recent = result.data?.messages
  const messages = useMemo(() => [...new Map([...older, ...(recent || [])].map((message) => [message._id, message])).values()], [older, recent])
  const byId = useMemo(() => new Map(messages.map((message) => [message._id, message])), [messages])
  const last = recent?.at(-1)?._id
  const title = current ? conversationTitle(current, user.id) : 'Conversation'
  const partner = current?.kind === 'direct' && current.members.find((member) => member?._id !== user.id)
  const people = useLoad(partner ? '/people?q=' + encodeURIComponent(partner.name) : null)
  const online = partner && (presence[partner._id] ?? people.data?.find((person) => person._id === partner._id)?.online)

  useEvent('connect', result.reload)
  useEvent('message', (payload) => { if (payload.id === id) result.reload() })
  useEvent('typing', (payload) => {
    if (payload.id === id && payload.user !== user.id) setTyping({ user: payload.user, at: Date.now() })
  })
  useEvent('presence', (payload) => setPresence((state) => ({ ...state, [payload.user]: payload.online })))

  useEffect(() => {
    if (!typing) return
    const timer = setTimeout(() => setTyping(null), 2200)
    return () => clearTimeout(timer)
  }, [typing])

  useEffect(() => {
    if (!last) return
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
    if (read.current === last) return
    api.put('/conversations/' + id + '/read', { message: last }).then(() => { read.current = last }).catch(() => {})
  }, [id, last])

  async function modify(message, fields) {
    const response = await act(() => api.patch('/conversations/' + id + '/messages/' + message._id, fields))
    if (!response) return false
    setOlder((items) => items.map((item) => item._id === message._id ? response.data : item))
    result.reload()
  }

  async function submit(event) {
    event.preventDefault()
    if (sending || (!body.trim() && (!files.length || edit))) return
    setSending(true)
    try {
      if (edit) {
        if (await modify(edit, { body }) === false) return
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
          return api.post('/conversations/' + id + '/messages', { body, replyTo: reply?._id, announcement, attachments })
        })
        if (!sent) return
        setFiles([])
      }
      setBody('')
      setReply(null)
      setEdit(null)
      setAnnouncement(false)
      result.reload()
    } finally {
      setSending(false)
    }
  }

  return <section className="thread">
    <header className="thread-header line split">
      <div><Link className="back-list" to="/">All conversations</Link><h2>{title}</h2>
        {partner && <p className="muted">{online ? partner.status : 'Offline'}{partner.statusMessage && ' · ' + partner.statusMessage}</p>}</div>
            <div className="line">{current && [false, true].map((video) => <button key={String(video)} type="button" onClick={async () => {
        const response = await act(() => api.post('/meetings', { title, video, conversation: id }))
        if (response) navigate('/meetings/' + response.data._id)
      }}>{video ? 'Video call' : 'Audio call'}</button>)}
      <button type="button" aria-pressed={searchOpen} aria-label="Search conversation" onClick={() => setSearchOpen(!searchOpen)}><Search size={18} /></button>{current && <ChatMenu conversation={current} reload={refresh} />}<button type="button" aria-pressed={pinnedOnly} onClick={() => setPinnedOnly(!pinnedOnly)}>{pinnedOnly ? 'All messages' : 'Pinned'}</button></div>
    </header>
    <div className="message-list" ref={scroller} aria-label="Messages">
      {searchOpen && <section className="card stack chat-search">
        <form role="search" className="line" onSubmit={(event) => {
          event.preventDefault()
          setTerm(new FormData(event.currentTarget).get('term').trim())
        }}><input name="term" type="search" aria-label="Find messages in this conversation" placeholder="Find messages" maxLength={100} /><button>Find</button></form>
        <LoadState result={searchResults} />
        {searchResults.data?.length === 0 && <p className="muted">No matching messages</p>}
        {searchResults.data?.map((message) => <article className="stack" key={message._id}><strong>{message.author?.name} · {time(message.createdAt)}</strong><p>{<RichMessage text={readable(message.body, current)} />}</p></article>)}
      </section>}
      <LoadState result={result} />
      {(more ?? result.data?.more) && <button onClick={async () => {
        const response = await act(() => api.get('/conversations/' + id + '/messages?before=' + messages[0]._id))
        if (response) {
          setOlder([...response.data.messages, ...older])
          setMore(response.data.more)
        }
      }}>Load earlier messages</button>}
      {result.data && messages.length === 0 && <Empty title="No messages yet">Start the conversation below.</Empty>}
      {messages.filter((message) => !pinnedOnly || message.pinned).map((message) => {
        const original = byId.get(message.replyTo)
        const receipts = Object.entries(current?.reads || {}).filter(([reader, date]) => reader !== user.id && date >= message.createdAt).length
        return <article key={message._id} className={'message' + (message.announcement ? ' announcement' : '')}>
          <Avatar user={message.author} />
          <div className="message-main">
            <div className="line message-meta"><strong>{message.author?.name || 'Former member'}</strong><time dateTime={message.createdAt}>{time(message.createdAt)}</time>
              {message.editedAt && <span>Edited</span>}{message.pinned && <span>Pinned</span>}{message.announcement && <span>Announcement</span>}{message.forwarded && <span>Forwarded</span>}</div>
            {message.replyTo && <blockquote>{original?.body?.slice(0, 120) || 'Earlier message'}</blockquote>}
            <p className={message.deletedAt ? 'muted' : ''}>{message.deletedAt ? 'Message deleted' : <RichMessage text={readable(message.body, current)} />}</p>
            {!message.deletedAt && message.attachments.map((file) => file && <FileItem key={file._id} file={file} />)}
            {!message.deletedAt && <div className="message-actions line">
              <button onClick={() => { setEdit(null); setReply(message) }}>Reply</button>{message.body && <button onClick={() => setForwarding(message)}>Forward</button>}
              <button onClick={() => modify(message, { pinned: !message.pinned })}>{message.pinned ? 'Unpin' : 'Pin'}</button>
              {message.author?._id === user.id && <>
                <button onClick={() => { setEdit(message); setReply(null); setBody(message.body) }}>Edit</button>
                <button onClick={() => { if (window.confirm('Delete this message?')) void modify(message, { remove: true }) }}>Delete</button>
              </>}
              <button onClick={() => {
                const reason = window.prompt('Why are you reporting this message?')?.trim()
                if (reason) void act(() => api.post('/reports', { message: message._id, reason }), 'Report sent')
              }}>Report</button>
              {emojis.map((emoji, index) => <button key={emoji} aria-label={'React ' + emoji} aria-pressed={message.reactions?.[index]?.includes(user.id) || false}
                onClick={() => modify(message, { emoji })}>{emoji}{message.reactions?.[index]?.length ? ' ' + message.reactions[index].length : ''}</button>)}
            </div>}
            {message.author?._id === user.id && receipts > 0 && <small className="muted">Seen by {receipts}</small>}
          </div>
        </article>
      })}
    </div>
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
          if (await act(() => api.post('/conversations/' + target + '/forward', { source: id, message: forwarding._id }), 'Message forwarded')) setForwarding(null)
        }}><option value="" disabled>Choose conversation</option>
          {destinations.data?.map((item) => <option key={item._id} value={item._id}>{conversationTitle(item, user.id)}</option>)}
        </select></label><button type="button" onClick={() => setForwarding(null)}>Cancel forward</button>
      </div>}
      {typing && <span className="muted" role="status">{current?.members.find((member) => member?._id === typing.user)?.name || 'Someone'} is typing…</span>}
      {(reply || edit) && <div className="line split"><span>{edit ? 'Editing message' : 'Replying to ' + (reply.author?.name || 'a message')}</span>
        <button type="button" onClick={() => { setReply(null); if (edit) setBody(''); setEdit(null) }}>Cancel</button></div>}
      <div className="line composer-row"><textarea ref={editor} aria-label="Message" aria-keyshortcuts="Control+Enter Meta+Enter" onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.currentTarget.form.requestSubmit()
        }
      }} rows={2} value={body} maxLength={4000} placeholder="Write a message" onChange={(event) => {
        setBody(event.target.value)
        if (socket?.connected) socket.volatile.emit('typing', id)
      }} /><button className="primary" aria-label={edit ? 'Save message' : 'Send message'} disabled={sending || (!body.trim() && (!files.length || Boolean(edit)))}><Send size={19} /></button></div>
      <div className="line">
        <button type="button" onClick={() => insert('**', '**')}>Bold</button>
        <button type="button" onClick={() => insert('_', '_')}>Italic</button>
        <button type="button" onClick={() => insert(String.fromCharCode(96), String.fromCharCode(96))}>Code</button>
        <details className="emoji-picker"><summary>Emoji</summary><div className="line">{emojis.map((emoji) =>
          <button key={emoji} type="button" aria-label={'Insert ' + emoji} onClick={() => insert(emoji)}>{emoji}</button>)}</div></details>
        {!edit && <VoiceButton onFile={(file) => addFiles([file])} disabled={sending || files.length >= 5} />}
        {!edit && <label className="line">Attach files<input className="attach-input" type="file" multiple
          accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.docx,.xlsx,.pptx" onChange={(event) => {
            addFiles([...event.target.files])
            event.target.value = ''
          }} /></label>}
        {!edit && files.length > 0 && <span className="line">{files.map((file) => file.name).join(', ')} <button type="button" onClick={() => setFiles([])}>Clear attachments</button></span>}
        {current?.kind === 'channel' && !edit && <label className="line"><input type="checkbox" checked={announcement} onChange={(event) => setAnnouncement(event.target.checked)} /> Announcement</label>}
        {current?.members.filter((member) => member?._id !== user.id).length > 0 && <label className="line">Mention
          <select value="" onChange={(event) => { if (event.target.value) setBody((value) => (value + ' @{' + event.target.value + '} ').slice(0, 4000)) }}>
            <option value="">Choose a person</option>{current.members.filter((member) => member?._id !== user.id).map((member) => <option key={member._id} value={member._id}>{member.name}</option>)}
          </select></label>}
      </div>
    </form>
  </section>
}

function readable(body, current) {
  return body.replace(/@\{([a-f\d]{24})\}/gi, (_match, id) => '@' + (current?.members.find((member) => member?._id === id)?.name || 'member'))
}
