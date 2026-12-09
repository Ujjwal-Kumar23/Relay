
const token = /(https?:\/\/[^\s<>"\x60]+|(?<![\w@.])www\.[^\s<>"\x60]+|@\{(?:[a-f\d]{24}|all)\}|\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60|(?<!\w)_[^_\n]+_(?!\w))/gi

export function RichMessage({ text, members = [] }) {
  return text.split(token).map((part, index) => {
    if (/^https?:\/\/|^www\./i.test(part)) {
      let address = part.replace(/[.,!?;:]+$/, '')
      while (address.endsWith(')') && address.split(')').length > address.split('(').length) address = address.slice(0, -1)
      try {
        const url = new URL(/^www\./i.test(address) ? 'https://' + address : address)
        if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return part
        return <span key={index}><a className="message-link" href={url.href} target="_blank" rel="noopener noreferrer">{address}</a>{part.slice(address.length)}</span>
      } catch { return part }
    }
    if (/^@\{all\}$/i.test(part)) return <strong className="mention" key={index}>@all</strong>
    if (/^@\{[a-f\d]{24}\}$/i.test(part)) {
      const name = members.find((member) => member?._id === part.slice(2, -1).toLowerCase())?.name
      return <strong className="mention" key={index}>@{name || 'member'}</strong>
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={index}><RichMessage text={part.slice(2, -2)} members={members} /></strong>
    if (part.startsWith('_') && part.endsWith('_') && part.length > 2) return <em key={index}><RichMessage text={part.slice(1, -1)} members={members} /></em>
    if (part.charCodeAt(0) === 96 && part.charCodeAt(part.length - 1) === 96 && part.length > 2) return <code key={index}>{part.slice(1, -1)}</code>
    return part
  })
}
