import { useState } from 'react'
import { useLoad } from '../hooks/useLoad.js'
import { useEvent } from '../context/realtime.jsx'
import { Empty, LoadState } from '../components/States.jsx'
import { FileItem } from '../components/FileItem.jsx'

export function FilesPage() {
  const [query, setQuery] = useState('')
  const result = useLoad('/files?q=' + encodeURIComponent(query))
  useEvent('message', result.reload)
  useEvent('team', result.reload)
  useEvent('connect', result.reload)

  return <section className="page">
    <h1>Files</h1>
    <input type="search" aria-label="Search files" placeholder="Search filenames" value={query} onChange={(event) => setQuery(event.target.value)} />
    <LoadState result={result} />
    {result.data?.length === 0 && <Empty title={query ? 'No matching files' : 'No files yet'}>Add files from a conversation to share them here.</Empty>}
    {result.data?.map((file) => <div className="card" key={file._id}><FileItem file={file} /></div>)}
  </section>
}
