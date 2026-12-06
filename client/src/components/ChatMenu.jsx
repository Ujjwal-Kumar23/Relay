import { Bell, BellOff, Archive, Ellipsis, Pin, PinOff } from 'lucide-react'
import { api } from '../services/api.js'
import { useFeedback } from '../context/feedback.jsx'

export function ChatMenu({ conversation, reload }) {
  return <details className="chat-menu">
    <summary aria-label="Conversation options"><Ellipsis size={19} /></summary>
    <div className="menu-items"><ConversationPreferences conversation={conversation} reload={reload} /></div>
  </details>
}

export function ConversationPreferences({ conversation, reload }) {
  const act = useFeedback()
  async function update(event, fields) {
    event.currentTarget.closest('details').open = false
    if (await act(() => api.patch('/conversations/' + conversation._id + '/preferences', fields))) reload()
  }
  return <>
      <button onClick={(event) => update(event, { pinned: !conversation.pinned })}>
        {conversation.pinned ? <PinOff size={16} /> : <Pin size={16} />}{conversation.pinned ? 'Unpin chat' : 'Pin chat'}
      </button>
      <button onClick={(event) => update(event, { muted: !conversation.muted })}>
        {conversation.muted ? <Bell size={16} /> : <BellOff size={16} />}{conversation.muted ? 'Unmute chat' : 'Mute chat'}
      </button>
      <button onClick={(event) => update(event, { archived: !conversation.archived })}>
        <Archive size={16} />{conversation.archived ? 'Restore chat' : 'Archive chat'}
      </button>
  </>
}
