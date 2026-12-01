import { z } from 'zod'

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const id = z.string().regex(/^[a-f\d]{24}$/i)
export const text = (length) => z.string().trim().min(1).max(length)
export function parse(schema, input) {
  const result = schema.safeParse(input)
  if (!result.success) throw new HttpError(400, result.error.issues[0].message)
  return result.data
}

export function errorHandler(error, _request, response, _next) {
  if (response.headersSent) return _next(error)
  if (error.name === 'MulterError') return response.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Upload one file up to 8 MB' })
  if (error.code === 11000) return response.status(409).json({ error: 'This record already exists' })
  if (error.name === 'ValidationError' || error.name === 'CastError') {
    return response.status(400).json({ error: 'Invalid data' })
  }
  const status = error.status >= 400 && error.status < 600 ? error.status : 500
  if (status === 500) console.error(error)
  response.status(status).json({ error: status >= 500 ? 'The service could not complete the request' : error.message })
}
