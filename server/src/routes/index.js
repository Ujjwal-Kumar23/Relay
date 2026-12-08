import { retentionConfig } from '../services/retention.js'
import { organizationRoutes } from './organization.js'
import { adminRoutes } from './admin.js'
import { fileRoutes } from './files.js'
import { activityRoutes } from './activity.js'
import { createStorage } from '../services/storage.js'
import { meetingRoutes } from './meetings.js'
import { Router } from 'express'
import { chatRoutes } from './chat.js'
import { teamRoutes } from './teams.js'
import { independentChannelRoutes } from './independent-channels.js'

export function workspaceRoutes(events, { iceServers = [], storage = createStorage() } = {}) {
  const router = Router()
  router.get('/retention', (_req, res) => res.json(retentionConfig()))
  router.use(chatRoutes(events))
  router.use(teamRoutes(events))
  router.use(independentChannelRoutes(events))
  router.use(meetingRoutes(events, iceServers))
  router.use(fileRoutes(storage))
  router.use(activityRoutes(events))
  router.use(adminRoutes(events))
  router.use(organizationRoutes())
  return router
}
