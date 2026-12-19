import { useDecision } from '../context/overlays.jsx'
import { MenuDetails } from './MenuDetails.jsx'
import { Bell, BellOff, Archive, Ellipsis, Pin, PinOff, Trash2, Users } from 'lucide-react'
import { api } from '../services/api.js'
import { useFeedback } from '../context/feedback.jsx'

export function ChatMenu({ conversation, reload, onMembers, onClear }) {
  return <MenuDetails className="chat-menu">
    <summary aria-label="Conversation options"><Ellipsis size={19} /></summary>
    <div className="menu-items"><ConversationPreferences conversation={conversation} reload={reload} onMembers={onMembers} onClear={onClear} /></div>
  </MenuDetails>
}

export function ConversationPreferences({ conversation, reload, onMembers, onClear }) {
  const ask = useDecision()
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
      {onMembers && <button type="button" onClick={(event) => {
        event.currentTarget.closest('details').open = false
        onMembers()
      }}><Users size={16} />View members</button>}
      <button type="button" className="danger" onClick={async (event) => {
        event.currentTarget.closest('details').open = false
        event.currentTarget.closest('details').querySelector('summary').focus({ preventScroll: true })
        if (!await ask('Delete chat?', 'This clears the history from your account. Other members keep their history.', 'Delete', { danger: true })) return
        if (await act(() => api.delete('/conversations/' + conversation._id + '/history'), 'Chat history cleared')) {
          reload()
          onClear?.()
        }
      }}><Trash2 size={16} />Delete chat</button>
  </>
}
