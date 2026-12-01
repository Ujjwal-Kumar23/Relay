import { Router } from 'express'
import { z } from 'zod'
import { Department, Organization, User } from '../models/index.js'
import { HttpError, id, parse, text } from '../middleware/http.js'
import { admin } from '../services/auth.js'
import { audit } from '../services/activity.js'

export function organizationRoutes() {
  const router = Router()
  router.use('/admin/organization', admin)
  router.get('/admin/organization', async (_req, res) => {
    const [organization, departments, totals] = await Promise.all([
      Organization.findOne({ key: 'workspace' }),
      Department.find().sort('name'),
      User.aggregate([{ $match: { department: { $ne: null } } }, { $group: { _id: '$department', count: { $sum: 1 } } }]),
    ])
    const counts = new Map(totals.map(({ _id, count }) => [String(_id), count]))
    res.json({ name: organization?.name || 'Relay', departments: departments.map((department) => ({
      ...department.toJSON(), count: counts.get(department.id) || 0,
    })) })
  })
  router.put('/admin/organization', async (req, res) => {
    const { name } = parse(z.object({ name: text(100) }), req.body)
    await Organization.updateOne({ key: 'workspace' }, { name }, { upsert: true })
    await audit(req.user.id, 'organization.rename', 'workspace', name)
    res.sendStatus(204)
  })
  router.post('/admin/organization/departments', async (req, res) => {
    const { name } = parse(z.object({ name: text(100) }), req.body)
    const department = await Department.create({ name, normalized: name.toLowerCase() })
    await audit(req.user.id, 'department.create', department.id, name)
    res.status(201).json(department)
  })
  router.patch('/admin/organization/departments/:departmentId', async (req, res) => {
    const { name } = parse(z.object({ name: text(100) }), req.body)
    const department = await Department.findByIdAndUpdate(parse(id, req.params.departmentId), { name, normalized: name.toLowerCase() })
    if (!department) throw new HttpError(404, 'Department unavailable')
    await audit(req.user.id, 'department.rename', department.id, name)
    res.sendStatus(204)
  })
  router.put('/admin/organization/members/:userId', async (req, res) => {
    const { department } = parse(z.object({ department: id.nullable() }), req.body)
    if (department && !await Department.exists({ _id: department })) throw new HttpError(404, 'Department unavailable')
    const user = parse(id, req.params.userId)
    if (!(await User.updateOne({ _id: user }, { department })).matchedCount) throw new HttpError(404, 'User unavailable')
    await audit(req.user.id, 'department.assign', user, department ?? 'Unassigned')
    res.sendStatus(204)
  })
  return router
}
