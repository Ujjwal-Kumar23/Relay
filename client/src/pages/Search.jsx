import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useSelector } from 'react-redux'
import { useLoad } from '../hooks/useLoad.js'
import { Empty, LoadState } from '../components/States.jsx'
import { conversationTitle } from './Chat.jsx'

export function Search() {
  const [query] = useSearchParams()
  const term = query.get('q')?.trim()
  const user = useSelector((state) => state.account.user)
  const result = useLoad(term ? '/search?q=' + encodeURIComponent(term) : null)
  const data = result.data
  const [category, setCategory] = useState('all')
  return <section className="page">
    <h1>Search</h1>
    {term && <p className="muted">Results for “{term}”</p>}
    {data && <div className="chat-filters" aria-label="Search result types">
      {['all', 'conversations', 'messages', 'files'].map((key) => <button key={key} aria-pressed={key === category} onClick={() => setCategory(key)}>
        {key[0].toUpperCase() + key.slice(1)} {key !== 'all' && '(' + data[key].length + ')'}
      </button>)}
    </div>}
    <LoadState result={result} />
    {data && category !== 'all' && !data[category].length && <Empty title={'No matching ' + category} />}
    {!term && <Empty title="Search your workspace">Enter a name, message, or filename.</Empty>}
    {data && !data.conversations.length && !data.messages.length && !data.files.length && <Empty title="No results" />}
    {(category === 'all' || category === 'conversations') && !!data?.conversations.length && <section className="stack"><h2>Conversations</h2>
      {data.conversations.map((item) => <Link className="card" key={item._id} to={'/chat/' + item._id}>{conversationTitle(item, user.id)}</Link>)}</section>}
    {(category === 'all' || category === 'messages') && !!data?.messages.length && <section className="stack"><h2>Messages</h2>
      {data.messages.map((item) => <Link className="card" key={item._id} to={'/chat/' + item.conversation}><strong>{item.author?.name}</strong><p>{item.body}</p></Link>)}</section>}
    {(category === 'all' || category === 'files') && !!data?.files.length && <section className="stack"><h2>Files</h2>
      {data.files.map((item) => <Link className="card" key={item._id} to={'/chat/' + item.conversation}>{item.name}</Link>)}</section>}
  </section>
}
