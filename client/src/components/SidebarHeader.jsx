import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, Plus, Search, X } from 'lucide-react'
import { SearchField } from './SearchField.jsx'
import './SidebarHeader.css'

export function SidebarHeader({ search, setSearch, view, setView, toggleCreate }) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef(null)
  const field = useRef(null)
  const input = useRef(null)

  function close() {
    setSearch('')
    setOpen(false)
    trigger.current.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (open) input.current.focus({ preventScroll: true })
  }, [open])

  useEffect(() => {
    if (!open) return
    // Wait for the click so clearing the filter cannot move a row before selection.
    function outside(event) {
      if (trigger.current.contains(event.target) || field.current.contains(event.target)) return
      setOpen(false)
      setSearch('')
    }
    function escape(event) {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      close()
    }
    document.addEventListener('click', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('click', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open, setSearch])

  return <div className="sidebar-header">
    <div className="line sidebar-heading">
      <h1>Chat</h1>
      <button type="button" className="filter-toggle" aria-label="Conversation filters"
        aria-expanded={expanded} aria-controls="conversation-filters" onClick={() => setExpanded(!expanded)}>
        <ChevronDown size={18} />
      </button>
      <button type="button" ref={trigger} className="sidebar-search-toggle" aria-label="Search chats"
        aria-expanded={open} aria-controls="conversation-search" onClick={() => open ? close() : setOpen(true)}>
        <Search size={20} />
      </button>
      <button type="button" aria-label="New conversation" onClick={toggleCreate}><Plus size={20} /></button>
    </div>
    <div className="sidebar-reveal" ref={field} id="conversation-search" data-open={open} inert={!open}>
      <div>
        <div className="search" role="search" aria-label="Conversations">
          <SearchField inputRef={input} value={search} onChange={setSearch} label="Filter conversations" />
          <button type="button" aria-label="Clear and close search" onClick={close}><X size={17} /></button>
        </div>
      </div>
    </div>
    <div className="sidebar-reveal sidebar-tabs" data-open={expanded}>
      <div>
        <div className="chat-filters" role="group" id="conversation-filters" aria-label="Conversation filters">
          {Object.entries({ active: 'Chats', pinned: 'Pinned', archived: 'Archived' }).map(([key, label]) =>
            <button type="button" key={key} aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>)}
        </div>
      </div>
    </div>
  </div>
}
