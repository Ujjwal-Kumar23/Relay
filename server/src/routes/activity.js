import { Router } from 'express'
import { Notification } from '../models/index.js'
import { id, parse } from '../middleware/http.js'

export function activityRoutes(events) {
  const router = Router()
  router.get('/activity/unread', async (req, res) => {
    res.json({ unread: await Notification.countDocuments({ user: req.user.id, readAt: null }) })
  })
  router.get('/activity', async (req, res) => {
    const [items, unread] = await Promise.all([
      Notification.find({ user: req.user.id }).sort('-createdAt').limit(100),
      Notification.countDocuments({ user: req.user.id, readAt: null }),
    ])
    res.json({ items, unread })
  })
  router.put('/activity/read-all', async (req, res) => {
    await Notification.updateMany({ user: req.user.id, readAt: null }, { readAt: new Date() })
    events.publish([req.user.id], 'activity', {})
    res.sendStatus(204)
  })
  router.put('/activity/:noticeId/read', async (req, res) => {
    await Notification.updateOne({ _id: parse(id, req.params.noticeId), user: req.user.id, readAt: null }, { readAt: new Date() })
    events.publish([req.user.id], 'activity', {})
    res.sendStatus(204)
  })
  return router
}
