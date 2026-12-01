import nodemailer from 'nodemailer'

export function createMailer({ smtpUrl, resendKey, from, clientOrigin, production = false, fetcher = fetch }) {
  if (!smtpUrl && !resendKey) return undefined
  if (!from) throw new Error('MAIL_FROM is required when email is enabled')
  if (production && new URL(clientOrigin).protocol !== 'https:') throw new Error('Password reset requires an HTTPS client origin')

  const send = resendKey
    ? createHttpsSender(resendKey, from, fetcher)
    : createSmtpSender(smtpUrl, from, production)
  function reset(to, token) {
    const link = new URL('/reset', clientOrigin)
    link.hash = new URLSearchParams({ token }).toString()
    return send(to, 'Reset your Relay password',
      'Open this one-time link within 30 minutes to reset your Relay password.\n\n' + link.href)
  }
  return { reset, notification: (to, text, target) => send(to, 'Relay workspace update',
    text + '\n\n' + new URL(target, clientOrigin).href) }
}

export function createResetMailer(options) {
  return createMailer(options)?.reset
}
function createHttpsSender(key, from, fetcher) {
  return async (to, subject, text) => {
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    })
    await response.body?.cancel()
    if (!response.ok) {
      const error = new Error('Email provider rejected the request')
      error.code = 'MAIL_HTTP_' + response.status
      throw error
    }
  }
}

function createSmtpSender(smtpUrl, from, production) {
  if (!URL.canParse(smtpUrl)) throw new Error('SMTP_URL must be a valid SMTP endpoint URL')
  const smtp = new URL(smtpUrl)
  if (!['smtp:', 'smtps:'].includes(smtp.protocol)) throw new Error('Use smtp:// or smtps:// for SMTP_URL')
  const secure = smtp.protocol === 'smtps:'
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(smtp.hostname)
  const transport = nodemailer.createTransport({
    host: smtp.hostname.replace(/^\[|\]$/g, ''),
    port: Number(smtp.port || (secure ? 465 : 587)),
    auth: smtp.username ? { user: decodeURIComponent(smtp.username), pass: decodeURIComponent(smtp.password) } : undefined,
    secure, requireTLS: !secure && (production || !local || Boolean(smtp.username)),
    disableFileAccess: true, disableUrlAccess: true,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000,
  })
  return (to, subject, text) => transport.sendMail({ from, to: [{ address: to }], subject, text })
}
