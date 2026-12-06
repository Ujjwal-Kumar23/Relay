import { useState } from 'react'
import { useLoad } from '../hooks/useLoad.js'
import { useEvent } from '../context/realtime.jsx'
import { Empty, LoadState } from '../components/States.jsx'
import { FileItem } from '../components/FileItem.jsx'

export function FilesPage() {
  const [query, setQuery] = useState('')
  const [pages, setPages] = useState([])
  const before = pages.at(-1)
  const result = useLoad('/files?q=' + encodeURIComponent(query) + (before ? '&before=' + before : ''))
  useEvent('message', result.reload)
  useEvent('team', result.reload)
  useEvent('connect', result.reload)

  return <section className="page">
    <h1>Files</h1>
    <input type="search" aria-label="Search files" placeholder="Search filenames" value={query} onChange={(event) => { setQuery(event.target.value); setPages([]) }} />
    <LoadState result={result} />
    {result.data?.length === 0 && <Empty title={query ? 'No matching files' : 'No files yet'}>Add files from a conversation to share them here.</Empty>}
    <div className="line">
      {before && <button type="button" onClick={() => setPages(pages.slice(0, -1))}>Newer files</button>}
      {result.data?.length === 100 && <button type="button" onClick={() => setPages([...pages, result.data.at(-1)._id])}>Older files</button>}
    </div>
    {result.data?.map((file) => <div className="card" key={file._id}><FileItem file={file} /></div>)}
  </section>
}
