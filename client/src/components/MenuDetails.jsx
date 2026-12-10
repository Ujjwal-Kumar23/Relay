import { useLayoutEffect, useRef } from 'react'
import { registerMenu } from '../hooks/useDismissibleMenu.js'

export function MenuDetails({ children, ...props }) {
  const unregister = useRef(null)
  useLayoutEffect(() => () => unregister.current?.(), [])

  function syncMenu(panel) {
    if (!panel.open) {
      unregister.current?.()
      unregister.current = null
      return
    }
    if (unregister.current) return
    unregister.current = registerMenu({
      panel, trigger: panel.querySelector(':scope > summary'),
      dismiss: () => { unregister.current = null; panel.open = false },
    })
  }

  return <details {...props} onToggle={(event) => syncMenu(event.currentTarget)} onClick={(event) => {
    const panel = event.currentTarget
    const summary = panel.querySelector(':scope > summary')
    if (event.defaultPrevented || event.target.closest('summary') !== summary) return
    // Native toggle events can be delayed or coalesced during rapid menu changes.
    event.preventDefault()
    panel.open = !panel.open
    syncMenu(panel)
  }}>{children}</details>
}
