const key = id => 'relay:device-preferences:' + id

export function preferences(id) {
  try { return JSON.parse(localStorage.getItem(key(id))) || {} } catch { return {} }
}

export function savePreferences(id, value) {
  localStorage.setItem(key(id), JSON.stringify(value))
  applyMotion(value.reduce)
}

export function applyMotion(reduce) {
  document.body.toggleAttribute('data-reduce-motion', Boolean(reduce))
  window.dispatchEvent(new Event('relay-motion'))
}

export function reduceMotion() {
  return document.body.hasAttribute('data-reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function preferredInput(id, kind) {
  const device = preferences(id)[kind]
  return device ? { deviceId: { ideal: device } } : true
}
