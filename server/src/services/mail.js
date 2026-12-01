import nodemailer from 'nodemailer'

export function createMailer({ smtpUrl, from, clientOrigin, production = false }) {
  if (!smtpUrl) return undefined
  if (!from) throw new Error('MAIL_FROM is required when SMTP is enabled')
  if (!URL.canParse(smtpUrl)) throw new Error('SMTP_URL must be a valid SMTP endpoint URL')
  const smtp = new URL(smtpUrl)
  if (!['smtp:', 'smtps:'].includes(smtp.protocol)) throw new Error('Use smtp:// or smtps:// for SMTP_URL')
  const secure = smtp.protocol === 'smtps:'
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(smtp.hostname)
  if (production && new URL(clientOrigin).protocol !== 'https:') throw new Error('Password reset requires an HTTPS client origin')
  const transport = nodemailer.createTransport({
    host: smtp.hostname.replace(/^\[|\]$/g, ''),
    port: Number(smtp.port || (secure ? 465 : 587)),
    auth: smtp.username ? { user: decodeURIComponent(smtp.username), pass: decodeURIComponent(smtp.password) } : undefined,
    secure, requireTLS: !secure && (production || !local || Boolean(smtp.username)),
    disableFileAccess: true, disableUrlAccess: true,
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10_000,
  })
  const send = (to, subject, text) => transport.sendMail({ from, to: [{ address: to }], subject, text })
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