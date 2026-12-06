import { v2 as cloudinary } from 'cloudinary'
import { HttpError } from '../middleware/http.js'

export function createStorage({ cloud = false, cloudUrl = process.env.CLOUDINARY_URL } = {}) {
  if (cloud) {
    if (!URL.canParse(cloudUrl)) throw new Error('CLOUDINARY_URL must be a valid Cloudinary environment URL')
    const credentials = new URL(cloudUrl)
    if (credentials.protocol !== 'cloudinary:' || !credentials.username || !credentials.password || !credentials.hostname) {
      throw new Error('CLOUDINARY_URL must specify a Cloudinary cloud name and API credentials')
    }
    cloudinary.config({
      cloud_name: credentials.hostname, api_key: decodeURIComponent(credentials.username),
      api_secret: decodeURIComponent(credentials.password), secure: true,
    })
  }
  const options = { resource_type: 'raw', type: 'authenticated' }
  return {
    async save(key, buffer) {
      if (!cloud) return { storage: 'local', key, data: buffer }
      await new Promise((resolve, reject) => {
        const upload = cloudinary.uploader.upload_stream({ ...options, public_id: key, overwrite: false },
          (error, value) => error ? reject(error) : resolve(value))
        upload.on('error', reject)
        upload.end(buffer)
      })
      return { storage: 'cloudinary', key }
    },
    async load(file) {
      if (file.storage === 'local') return file.data
      if (!cloud) throw new HttpError(503, 'Cloud media storage is unavailable')
      const url = cloudinary.utils.private_download_url(file.key, null, { ...options, secure: true, expires_at: Math.floor(Date.now() / 1000) + 60 })
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' })
      if (!response.ok) throw new HttpError(502, 'Could not retrieve this attachment')
      return Buffer.from(await response.arrayBuffer())
    },
    async remove(file) {
      if (file.storage !== 'cloudinary') return
      if (!cloud) throw new HttpError(503, 'Cloud media storage is unavailable')
      const { result } = await cloudinary.uploader.destroy(file.key, { ...options, invalidate: true })
      if (!['ok', 'not found'].includes(result)) throw new HttpError(502, 'Could not remove cloud media')
    },
  }
}
