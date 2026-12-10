export const priorities = ['normal', 'fyi', 'urgent', 'important', 'alert', 'warning', 'announcement', 'action-needed']

export function messagePriority(message) {
  return message.announcement ? 'announcement' : message.priority || 'normal'
}

export function priorityLabel(priority) {
  if (priority === 'action-needed') return 'Action Needed'
  return ['normal', 'fyi'].includes(priority) ? '' : priority[0].toUpperCase() + priority.slice(1)
}
