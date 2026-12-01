import { fileTypeFromBuffer } from 'file-type'
import { HttpError } from '../middleware/http.js'

export const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
export async function detectImage(buffer) {
  const result = buffer?.length && await fileTypeFromBuffer(buffer).catch(() => null)
  if (!result || !imageTypes.has(result.mime)) throw new HttpError(415, 'Choose a PNG, JPEG, WebP or GIF image')
  return result.mime
}
