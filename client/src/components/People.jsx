import { useState } from 'react'
import { useLoad } from '../hooks/useLoad.js'
import { Avatar } from './Avatar.jsx'
import { LoadState } from './States.jsx'

export function People({ selected, onChange, roster, exclude = [], legend = 'People' }) {
  const [query, setQuery] = useState('')
  const result = useLoad(roster ? null : '/people?q=' + encodeURIComponent(query))
  const people = (roster?.filter((user) => user.name.toLowerCase().includes(query.toLowerCase())) || result.data || [])
    .filter((user) => !exclude.includes(user._id))
  return <fieldset className="people">
    <legend>{legend}{selected.length > 0 && ' (' + selected.length + ')'}</legend>
    <input aria-label={'Search ' + legend.toLowerCase()} placeholder="Search by name" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
    <LoadState result={result} />
    <div className="people-options">
      {people.map((user) => <label key={user._id} className="line">
        <input type="checkbox" checked={selected.includes(user._id)} onChange={(event) => onChange(event.target.checked
          ? [...selected, user._id] : selected.filter((id) => id !== user._id))} />
        <Avatar user={user} presence />{user.name}
      </label>)}
      {!result.loading && people.length === 0 && <p className="muted">No people found</p>}
    </div>
  </fieldset>
}
