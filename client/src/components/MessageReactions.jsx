import { reduceMotion } from '../services/devicePreferences.js'
import { useLayoutEffect, useRef, useState } from 'react'
import { Avatar } from './Avatar.jsx'
import { Panel } from './ConversationDetails.jsx'

export function MessageReactions({ emojis, reactions, members, user, react }) {
  const [open, setOpen] = useState(false)
  const badge = useRef(null)
  const previous = useRef(null)
  const groups = emojis.flatMap((emoji, index) => {
    const readers = [...new Set(reactions?.[index] || [])]
    return readers.length ? [{ emoji, readers }] : []
  })
  const count = groups.reduce((sum, { readers }) => sum + readers.length, 0)
  const signature = groups.flatMap(({ emoji, readers }) => readers.map((reader) => emoji + reader)).sort().join('|')
  useLayoutEffect(() => {
    const current = new Set(signature ? signature.split('|') : [])
    const added = previous.current && [...current].some((reaction) => !previous.current.has(reaction))
    previous.current = current
    if (!added || !badge.current || reduceMotion()) return
    const animation = badge.current.animate([
      { scale: '.94' }, { scale: '1.09', offset: .52 }, { scale: '1' },
    ], { duration: 220, easing: 'ease-out' })
    return () => animation.cancel()
  }, [signature])
  if (!groups.length && !open) return null

  const people = new Map((members || []).filter(Boolean).map((member) => [member._id, member]))
  return <>
    {groups.length > 0 && <button ref={badge} type="button" className="reaction-badge" aria-haspopup="dialog"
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
