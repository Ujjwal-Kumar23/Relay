import { useLayoutEffect, useRef } from 'react'
import { useDismissibleMenu } from '../hooks/useDismissibleMenu.js'

// In-flow panels keep their original layout and participate in the same dismissal stack.
export function GlassPopover({ as: Surface = 'section', trigger, dismiss, children, ...props }) {
  const panel = useRef(null)
  const anchor = useRef(null)
  useLayoutEffect(() => {
    const node = panel.current
    anchor.current = document.querySelector(trigger) || document.activeElement
    const observer = new IntersectionObserver(([entry]) => {
      node.toggleAttribute('data-relay-popover', entry.isIntersecting)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [trigger])
  useDismissibleMenu({ open: true, trigger: anchor, panel, dismiss })
  return <Surface {...props} ref={panel} data-relay-popover="">{children}</Surface>
}
