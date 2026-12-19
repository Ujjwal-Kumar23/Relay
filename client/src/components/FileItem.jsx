import { useEffect, useState } from 'react'
import { Download, Eye, FileText } from 'lucide-react'
import { api } from '../services/api.js'
import { useFeedback } from '../context/feedback.jsx'

const fileSize = (bytes) => bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? Math.round(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'

export function FileItem({ file }) {
  const [preview, setPreview] = useState(null)
  const [dialog, setDialog] = useState(null)
  const act = useFeedback()
  const canPreview = file.mime.startsWith('image/') || file.mime === 'application/pdf' || file.mime.startsWith('audio/')

  useEffect(() => {
    if (!preview) return
    return () => URL.revokeObjectURL(preview)
  }, [preview])
  useEffect(() => {
    if (dialog && preview && !dialog.open) dialog.showModal()
  }, [dialog, preview])

  async function open(show) {
    const response = await act(() => api.get('/files/' + file._id + '/content', { responseType: 'blob' }))
    if (!response) return
    const url = URL.createObjectURL(response.data)
    if (show) {
      setPreview(url)
      return
    }
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = file.name
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
  return <div className="file-item line split">
    <span className="line file-name"><FileText size={18} /><span>{file.name}</span><small className="muted">{fileSize(file.size)}</small></span>
    <div className="line">
      {canPreview && <button type="button" aria-label={'Preview ' + file.name} onClick={() => open(true)}><Eye size={17} /></button>}
      <button type="button" aria-label={'Download ' + file.name} onClick={() => open(false)}><Download size={17} /></button>
    </div>
    {preview && <dialog className="file-preview stack" aria-label={file.name} closedby="any" ref={setDialog} onClose={() => setPreview(null)}>
      <div className="line split"><strong>{file.name}</strong><form method="dialog"><button>Close preview</button></form></div>
      {file.mime === 'application/pdf' ? <iframe src={preview} title={file.name} /> : file.mime.startsWith('audio/') ? <audio controls src={preview} aria-label={file.name} /> : <img src={preview} alt={file.name} />}
    </dialog>}
  </div>
}
