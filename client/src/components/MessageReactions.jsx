import { useState } from 'react'
import { Avatar } from './Avatar.jsx'
import { Panel } from './ConversationDetails.jsx'

export function MessageReactions({ emojis, reactions, members, user, react }) {
  const [open, setOpen] = useState(false)
  const groups = emojis.flatMap((emoji, index) => {
    const readers = [...new Set(reactions?.[index] || [])]
    return readers.length ? [{ emoji, readers }] : []
  })
  if (!groups.length && !open) return null

  const count = groups.reduce((sum, { readers }) => sum + readers.length, 0)
  const people = new Map((members || []).filter(Boolean).map((member) => [member._id, member]))
  return <>
    {groups.length > 0 && <button type="button" className="reaction-badge" aria-haspopup="dialog"
      aria-label={'View reactions, ' + count + (count === 1 ? ' reaction' : ' reactions')} onClick={() => setOpen(true)}>
      {groups.map(({ emoji, readers }) => <span key={emoji} aria-hidden="true" className="reaction-badge-item">
        <span>{emoji}</span>{readers.length > 1 && <span>{readers.length}</span>}
      </span>)}
    </button>}
    {open && <Panel title="Message reactions" closeLabel="Close reactions" close={() => setOpen(false)}>
      {!groups.length && <p className="muted">No reactions yet.</p>}
      {groups.map(({ emoji, readers }) => <section key={emoji} className="reaction-roster" aria-label={emoji}>
        <h3>{emoji} <span className="muted">{readers.length} {readers.length === 1 ? 'reaction' : 'reactions'}</span></h3>
        <ul className="conversation-roster">{readers.map((id) => {
          const member = people.get(id)
          return <li key={id} className="line">
            <Avatar user={member} />
            <strong>{member?.name || (id === user ? 'You' : 'Former member')}</strong>
            {id === user && <button type="button" className="remove-reaction" onClick={(event) => {
              event.currentTarget.closest('dialog').close()
              setOpen(false)
              react(emoji, event.currentTarget.closest('.message'), event)
            }}
              aria-label={'Remove your ' + emoji + ' reaction'}>Remove</button>}
          </li>
        })}</ul>
      </section>)}
    </Panel>}
  </>
}
