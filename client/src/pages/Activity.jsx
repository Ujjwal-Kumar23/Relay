import { Link } from 'react-router-dom'
import { useLoad } from '../hooks/useLoad.js'
import { useEvent } from '../context/realtime.jsx'
import { useFeedback } from '../context/feedback.jsx'
import { api } from '../services/api.js'
import { Empty, LoadState } from '../components/States.jsx'

export function Activity() {
  const result = useLoad('/activity')
  const act = useFeedback()
  useEvent('activity', result.reload)
  useEvent('connect', result.reload)
  async function read(path) {
    if (await act(() => api.put(path))) {
      result.reload()

    }
  }
  return <section className="page">
    <div className="line split"><h1>Activity</h1>{result.data?.unread > 0 && <button onClick={() => read('/activity/read-all')}>Mark all read</button>}</div>
    <LoadState result={result} />
    {result.data?.items.length === 0 && <Empty title="No activity yet" />}
    {result.data?.items.map((item) => <article key={item._id} className="card line split">
      <div>{item.target ? <Link className="activity-link" to={item.target} onClick={() => { if (!item.readAt) void read('/activity/' + item._id + '/read') }}>{item.text}</Link> : <p>{item.text}</p>}
        <p className="muted">{new Date(item.createdAt).toLocaleString()}</p></div>
      {!item.readAt && <button onClick={() => read('/activity/' + item._id + '/read')}>Mark read</button>}
    </article>)}
  </section>
}
