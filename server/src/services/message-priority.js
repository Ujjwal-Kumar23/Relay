export const priorities = ['normal', 'urgent', 'important', 'alert', 'warning', 'announcement']

export function messagePriority(message) {
  return message.announcement ? 'announcement' : message.priority || 'normal'
}

export function priorityLabel(priority) {
  return priority === 'normal' ? '' : priority[0].toUpperCase() + priority.slice(1)
}
