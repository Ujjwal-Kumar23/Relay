export const priorities = ['normal', 'fyi', 'urgent', 'important', 'alert', 'warning', 'announcement']

export function messagePriority(message) {
  return message.announcement ? 'announcement' : message.priority || 'normal'
}

export function priorityLabel(priority) {
  return ['normal', 'fyi'].includes(priority) ? '' : priority[0].toUpperCase() + priority.slice(1)
}
