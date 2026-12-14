import { useEffect, useRef, useState } from 'react'
import { useFeedback } from '../context/feedback.jsx'

const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
const pasted = new WeakSet()
export const attachmentLimit = 5

function readImages(data) {
  if (!data) return []
  // Chromium exposes the same image through both collections. Use only one.
  const images = Array.from(data.files || []).filter(file => file.type.startsWith('image/'))
  if (images.length) return images
  return Array.from(data.items || []).filter(item => item.kind === 'file' && item.type.startsWith('image/'))
    .map(item => item.getAsFile())
}

async function duplicate(file, selected) {
  const candidates = selected.filter(other => other.size === file.size && other.type === file.type)
  if (!candidates.length) return false
  const bytes = new Uint8Array(await file.arrayBuffer())
  for (const other of candidates) {
    const previous = new Uint8Array(await other.arrayBuffer())
    if (bytes.every((byte, i) => byte === previous[i])) return true
  }
  return false
}

export function useImagePaste(files, addFiles, blocked) {
  const act = useFeedback()
  const [reading, setReading] = useState(false)
  const number = useRef(0)
  const busy = useRef(false)

  function onPaste(event) {
    void act(async () => {
      let images
      try {
        images = readImages(event.clipboardData)
      } catch {
        throw new Error('Could not read the clipboard. Try attaching the image instead.')
      }
      if (!images.length) return
      event.preventDefault()
      if (blocked || busy.current) throw new Error('Finish the current action before pasting an image.')
      busy.current = true
      setReading(true)
      const accepted = []
      let warning
      try {
        for (const file of images) {
          if (files.length + accepted.length >= attachmentLimit) {
            warning = 'You can attach up to five files per message.'
            break
          }
          if (!file?.size) {
            warning = 'Could not read the image. Copy it again or attach it as a file.'
          } else if (!extensions[file.type]) {
            warning = 'Choose a PNG, JPEG, WebP or GIF image.'
          } else if (file.size > 8 * 1024 * 1024) {
            warning = 'Choose an image up to 8 MB.'
          } else if (await duplicate(file, [...files, ...accepted])) {
            warning = 'This image is already attached.'
          } else {
            const image = new File([file], 'Screenshot-' + ++number.current + '.' + extensions[file.type], { type: file.type })
            pasted.add(image)
            accepted.push(image)
          }
        }
      } catch {
        warning = 'Could not read the image. Copy it again or attach it as a file.'
      } finally {
        if (accepted.length) addFiles(accepted)
        busy.current = false
        setReading(false)
      }
      if (warning) throw new Error(warning)
    })
  }
  return { onPaste, reading }
}

export function isPastedImage(file) {
  return pasted.has(file)
}

export function ClipboardImage({ file, remove }) {
  const ref = useRef(null)
  const act = useFeedback()
  useEffect(() => {
    const url = URL.createObjectURL(file)
    ref.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <img ref={ref} width="40" height="40" style={{ objectFit: 'contain' }} alt={'Preview of ' + file.name}
    onError={() => {
      remove()
      void act(() => Promise.reject(new Error('Could not preview the pasted image. Try another image.')))
    }} />
}
