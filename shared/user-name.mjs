export const nameTaken = 'This name is already taken. Please choose another name.'
export const normalizeUserName = (name) => name.trim().replace(/\s+/gu, ' ')
export const userNameKey = (name) => normalizeUserName(name).toLowerCase()
