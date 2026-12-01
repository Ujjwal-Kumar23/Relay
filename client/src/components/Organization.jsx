import { api } from '../services/api.js'
import { useFeedback } from '../context/feedback.jsx'
import { useLoad } from '../hooks/useLoad.js'
import { LoadState } from './States.jsx'

export function Organization() {
  const info = useLoad('/admin/organization')
  const people = useLoad('/admin/users')
  const act = useFeedback()
  const base = '/admin/organization'
  async function save(task) {
    if (!await act(task, 'Organization updated')) return
    info.reload()
    people.reload()
  }
  return <section className="stack" aria-label="Organization management">
    <LoadState result={info} /><LoadState result={people} />
    {info.data && <>
      <NameForm label="Organization name" value={info.data.name} submit={(name) => save(() => api.put(base, { name }))} />
      <h2>Departments</h2>
      <NameForm label="New department" submit={(name) => save(() => api.post(base + '/departments', { name }))} />
      {!info.data.departments.length && <p className="muted">No departments yet.</p>}
      {info.data.departments.map((item) => <div className="card stack" key={item._id}>
        <NameForm label="Department name" value={item.name} submit={(name) => save(() => api.patch(base + '/departments/' + item._id, { name }))} />
        <span className="muted">{item.count} members</span>
      </div>)}
      <h2>Department assignments</h2>
      {people.data?.map((user) => <label className="card line split" key={user.id}>{user.name}
        <select value={user.department || ''} onChange={(event) => {
          const department = event.target.value || null
          void save(() => api.put(base + '/members/' + user.id, { department }))
        }}><option value="">Unassigned</option>{info.data.departments.map((item) =>
          <option key={item._id} value={item._id}>{item.name}</option>)}</select>
      </label>)}
    </>}
  </section>
}

function NameForm({ label, value, submit }) {
  return <form className="line" onSubmit={(event) => {
    event.preventDefault()
    const form = event.currentTarget
    const name = new FormData(form).get('name').trim()
    if (name) { void submit(name); if (!value) form.reset() }
  }}><label>{label}<input name="name" required maxLength={100} key={value} defaultValue={value} /></label><button>Save</button></form>
}
