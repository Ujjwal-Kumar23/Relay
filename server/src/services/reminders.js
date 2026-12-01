import { Meeting } from '../models/index.js'
import { notify } from './activity.js'

export async function deliverReminders(events, now = new Date()) {
  const due = await Meeting.find({ cancelled: { $ne: true }, reminderAt: { $lte: now }, endsAt: { $gt: now } }).limit(100)
  for (const meeting of due) {
    const participants = meeting.participants.filter((user) => meeting.responses.get(String(user)) !== 'declined')
    await notify(events, participants, 'reminder', meeting.title + ' starts soon', '/meetings/' + meeting.id,
      'reminder:' + meeting.id + ':' + meeting.startsAt.toISOString())
    await Meeting.updateOne({ _id: meeting.id, reminderAt: meeting.reminderAt }, { $unset: { reminderAt: '' } })
  }
}

export function startReminders(events) {
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    try {
      await deliverReminders(events)
    } catch (error) {
      console.error('Meeting reminders failed:', error)
    } finally {
      running = false
    }
  }
  const timer = setInterval(tick, 30_000)
  timer.unref()
  void tick()
}
