import { useLayoutEffect, useRef } from 'react'
import { registerMenu } from '../hooks/useDismissibleMenu.js'

// Menus anchored in a scrolling list need to fit inside its visible bounds.
function fitListMenu(panel) {
  const content = panel.closest('main.content')
  const menu = panel.querySelector(':scope > .menu-items')
  if (!content || !menu || !panel.matches('.team-menu')) return
  const position = () => {
    const bounds = content.getBoundingClientRect()
    const anchor = panel.getBoundingClientRect()
    const above = anchor.top - bounds.top - 8
    const below = bounds.bottom - anchor.bottom - 8
    const up = below < menu.scrollHeight + 2 && above > below
    menu.dataset.opensUp = String(up)
    menu.style.maxHeight = Math.max(0, up ? above : below) + 'px'
  }
  position()
  const observer = new ResizeObserver(position)
  observer.observe(content)
  content.addEventListener('scroll', position)
  return () => {
    observer.disconnect()
    content.removeEventListener('scroll', position)
  }
}

export function MenuDetails({ children, className, onToggle, ...props }) {
  const unregister = useRef(null)
  useLayoutEffect(() => () => unregister.current?.(), [])

  function syncMenu(panel) {
    for (const child of panel.children) if (child.tagName !== 'SUMMARY') child.inert = !panel.open
    if (!panel.open) {
      unregister.current?.()
      unregister.current = null
      return
    }
    if (unregister.current) return
    const stopPositioning = fitListMenu(panel)
    const unregisterMenu = registerMenu({
      panel, trigger: panel.querySelector(':scope > summary'),
      dismiss: () => {
        stopPositioning?.()
        unregister.current = null
        panel.open = false
        syncMenu(panel)
      },
    })
    unregister.current = () => { stopPositioning?.(); unregisterMenu() }
  }

  return <details {...props} className={['relay-menu', className].filter(Boolean).join(' ')} onToggle={(event) => { syncMenu(event.currentTarget); onToggle?.(event) }} onClick={(event) => {
    const panel = event.currentTarget
    const summary = panel.querySelector(':scope > summary')
    if (event.defaultPrevented || event.target.closest('summary') !== summary) return
    // Native toggle events can be delayed or coalesced during rapid menu changes.
    event.preventDefault()
    panel.open = !panel.open
    syncMenu(panel)
  }}>{children}</details>
}
