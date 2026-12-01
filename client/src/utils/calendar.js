export function dayKey(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function addDays(date, count) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count)
}

export function viewDays(date, view) {
  if (view === 'day') return [date]
  const first = view === 'month' ? new Date(date.getFullYear(), date.getMonth(), 1) : date
  const start = addDays(first, -((first.getDay() + 6) % 7))
  return Array.from({ length: view === 'month' ? 42 : 7 }, (_, index) => addDays(start, index))
}

export function localInput(value) {
  const date = new Date(value)
  return dayKey(date) + 'T' + [date.getHours(), date.getMinutes()].map((number) => String(number).padStart(2, '0')).join(':')
}
