import nodemailer from 'nodemailer'
import { day, reserveMail } from './mail-limit.js'

export function createMailer({ smtpUrl, resendKey, brevoKey, brevoFrom, from, clientOrigin, production = false, fetcher = fetch }) {
  if (!smtpUrl && !resendKey && !brevoKey) return undefined
  if (brevoKey && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(brevoFrom ?? '')) {
    throw new Error('BREVO_FROM must contain the verified sender email address')
  }
  if (!smtpUrl && !resendKey) from = brevoFrom
  if (!from) throw new Error('MAIL_FROM is required when email is enabled')
  if (production && new URL(clientOrigin).protocol !== 'https:') throw new Error('Password reset requires an HTTPS client origin')

  const brevo = brevoKey && createBrevoSender(brevoKey, brevoFrom, fetcher)
  const send = resendKey
    ? createHttpsSender(resendKey, from, fetcher)
    : smtpUrl ? createSmtpSender(smtpUrl, from, production) : brevo
  function reset(to, token) {
    const link = new URL('/reset', clientOrigin)
    link.hash = new URLSearchParams({ token }).toString()
    return send(to, 'Reset your Relay password',
      'Open this one-time link within 30 minutes to reset your Relay password.\n\n' + link.href, 'reset')
  }
  return {
    reset,
    verification: brevo ? (to, code) => brevo(to, 'Your Relay verification code',
      `Your Relay verification code is ${code}. It expires in 5 minutes. If you did not request this code, you can ignore this email.`) : undefined,
    notification: (to, text, target) => send(to, 'Relay workspace update', text + '\n\n' + new URL(target, clientOrigin).href),
  }
}

function createBrevoSender(key, email, fetcher) {
  return async (to, subject, textContent, pool = 'general') => {
    await reserveMail('brevo-' + pool, pool === 'reset' ? 50 : 250, day, Date.now())
    const response = await fetcher('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: { name: 'Relay', email }, to: [{ email: to }], subject, textContent }),
      signal: AbortSignal.timeout(10_000), redirect: 'error',
    })
    await response.body?.cancel()
    if (response.status !== 201) {
      const error = new Error('Email provider rejected the request')
      error.code = 'MAIL_HTTP_' + response.status
      throw error
    }
  }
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
