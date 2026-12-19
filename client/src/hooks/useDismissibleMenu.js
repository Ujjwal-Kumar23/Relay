import { useEffectEvent, useLayoutEffect } from 'react'

const menus = []

function dismissAfter(index) {
  const dismissed = menus.splice(index + 1)
  for (const menu of dismissed.reverse()) menu.dismiss()
  if (!menus.length) stopListening()
}

function dismissOutside(event) {
  const path = event.composedPath()
  dismissAfter(menus.findLastIndex(({ trigger, panel }) => path.includes(trigger) || path.includes(panel)))
}

function onKeyboardClick(event) {
  if (event.detail === 0) dismissOutside(event)
}

function onFocus(event) {
  if (menus.at(-1)?.dismissOnFocusOutside) dismissOutside(event)
}

function onEscape(event) {
  const menu = menus.at(-1)
  if (!menu || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  const dialog = event.target.closest?.('dialog[open]')
  if (dialog && !dialog.contains(menu.trigger)) return
  event.preventDefault()
  event.stopPropagation()
  dismissAfter(menus.length - 2)
  menu.trigger.focus({ preventScroll: true })
}

function startListening() {
  document.addEventListener('pointerdown', dismissOutside, true)
  document.addEventListener('click', onKeyboardClick)
  document.addEventListener('focusin', onFocus)
  document.addEventListener('keydown', onEscape, true)
}

function stopListening() {
  document.removeEventListener('pointerdown', dismissOutside, true)
  document.removeEventListener('click', onKeyboardClick)
  document.removeEventListener('focusin', onFocus)
  document.removeEventListener('keydown', onEscape, true)
}

export function registerMenu(menu) {
  // A menu launched from another menu belongs to that branch, even when it is portaled.
  // A closed details element may still be registered until its deferred toggle event.
  // Its replacement must survive that cleanup, even if it reuses the same summary.
  const parent = menus.findLastIndex(({ panel }) => !panel.matches('details:not([open])') && panel.contains(menu.trigger))
  dismissAfter(parent)
  if (!menus.length) startListening()
  menus.push(menu)
  return () => {
    const index = menus.indexOf(menu)
    if (index === -1) return
    menus.splice(index, 1)
    dismissAfter(index - 1)
  }
}

export function useDismissibleMenu({ open, trigger, panel, dismiss, dismissOnFocusOutside = false }) {
  const close = useEffectEvent(dismiss)
  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return
    return registerMenu({ trigger: trigger.current, panel: panel.current, dismiss: () => close(), dismissOnFocusOutside })
  }, [open, trigger, panel, dismissOnFocusOutside])
}
