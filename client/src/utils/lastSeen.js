const dateTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
const calendarDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

export function formatLastSeen(value, now = new Date()) {
  if (!value) return ''
  const timestamp = new Date(value)
  if (!Number.isFinite(timestamp.getTime())) return ''
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const day = timestamp.toDateString()
  const when = day === now.toDateString() ? 'today'
    : day === yesterday.toDateString() ? 'yesterday'
    : calendarDate.format(timestamp)
  return 'Last seen ' + when + ' at ' + dateTime.format(timestamp)
}
