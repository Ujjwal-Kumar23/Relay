import { useState } from 'react'

const everyone = { _id: 'all', name: 'all' }

export function readDraft(text, members = []) {
  const mentions = []
  let offset = 0
  const body = text.replace(/@\{([a-f\d]{24}|all)\}/gi, (token, id, index) => {
    const member = id.toLowerCase() === 'all' ? everyone : members.find((person) => person?._id === id.toLowerCase())
    if (!member) return token
    const label = '@' + member.name
    const start = index + offset
    mentions.push({ start, end: start + label.length, id: member._id })
    offset += label.length - token.length
    return label
  })
  return { body, mentions }
}

export function useMentions(body, setBody, members, userId, editor, allowAll) {
  const [mentions, setMentions] = useState([])
  const [query, setQuery] = useState(null)
  const [active, setActive] = useState(0)
  const matches = query ? [...(allowAll ? [everyone] : []), ...members].filter((member) => member && member._id !== userId &&
    member.name.toLowerCase().includes(query.value.toLowerCase())).slice(0, 8) : []

  function change(value, caret, detect = true) {
    let start = 0
    while (start < body.length && start < value.length && body[start] === value[start]) start++
    let previousEnd = body.length
    let nextEnd = value.length
    while (previousEnd > start && nextEnd > start && body[previousEnd - 1] === value[nextEnd - 1]) {
      previousEnd--
      nextEnd--
    }
    const delta = nextEnd - previousEnd
    const next = mentions.flatMap((item) => {
      if (item.end <= start) return [item]
      if (item.start >= previousEnd) return [{ ...item, start: item.start + delta, end: item.end + delta }]
      return []
    })
    setMentions(next)
    setBody(value)
    const match = detect && value.slice(0, caret).match(/(?:^|\s)@([^@\n]{0,48})$/)
    const index = match && caret - match[1].length - 1
    setQuery(match && !next.some((item) => item.start === index) ? { start: index, end: caret, value: match[1] } : null)
    setActive(0)
    return next
  }

  function select(member) {
    const label = '@' + member.name
    const end = query.start + label.length
    const value = body.slice(0, query.start) + label + ' ' + body.slice(query.end)
    if (value.length > 4000) return
    const next = change(value, end + 1, false)
    setMentions([...next, { start: query.start, end, id: member._id }])
    editor.current.focus()
    requestAnimationFrame(() => editor.current?.setSelectionRange(end + 1, end + 1))
  }

  function handleKey(event) {
    if (!query) return false
    if (event.key === 'Escape') {
      setQuery(null)
    } else if (!matches.length) return false
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      setActive((index) => (index + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
    } else if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey)) {
      select(matches[active % matches.length])
    } else return false
    event.preventDefault()
    return true
  }

  function load(text) {
    const draft = readDraft(text, members)
    setBody(draft.body)
    setMentions(draft.mentions)
    setQuery(null)
  }

  function serialize() {
    return [...mentions].sort((a, b) => b.start - a.start)
      .reduce((text, mention) => text.slice(0, mention.start) + '@{' + mention.id + '}' + text.slice(mention.end), body)
  }

  return { matches, active, change, select, handleKey, load, serialize, close: () => setQuery(null) }
}
