import { BellRing, Info, Megaphone, Star, TriangleAlert, Zap } from 'lucide-react'

const icons = { fyi: Info, urgent: Zap, important: Star, alert: BellRing, warning: TriangleAlert, announcement: Megaphone }
export const priorityLabels = {
  normal: 'Normal', fyi: 'FYI', urgent: 'Urgent', important: 'Important', alert: 'Alert', warning: 'Warning', announcement: 'Announcement',
}

export function PriorityTag({ priority }) {
  const Icon = icons[priority]
  if (!Icon) return null
  return <span className="message-priority-tag" data-priority={priority}><Icon size={15} aria-hidden="true" />{priorityLabels[priority]}</span>
}

export function PrioritySelect({ value, change, canAnnounce, disabled }) {
  const Icon = icons[value]
  return <label className="priority-select" data-priority={value}>
    <span>Priority</span>
    {Icon && <Icon size={15} aria-hidden="true" />}
    <select aria-label="Message priority" value={value} onChange={(event) => change(event.target.value)} disabled={disabled}>
      {Object.entries(priorityLabels).filter(([key]) => key !== 'announcement' || canAnnounce).map(([key, label]) =>
        <option key={key} value={key}>{label}</option>)}
    </select>
  </label>
}
