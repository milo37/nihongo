import { useEffect } from 'react'
import type { RefObject } from 'react'

/**
 * JLP-1001: a start refusal is a toast, and a toast must not cover the start
 * button. When one shows, scroll the page just enough that the button sits
 * above the toast stack. The page's bottom padding (--toast-stack-height,
 * #1262) leaves room to scroll. Measured, not a fixed offset, so it holds with
 * or without the phone tab bar and for any toast height.
 */
export const useStartAboveToasts = (
  containerRef: RefObject<HTMLElement | null>,
  isToastShown: boolean
): void => {
  useEffect(() => {
    if (!isToastShown) return
    let frame = 0
    let tries = 0
    const keepAbove = () => {
      const region = document.querySelector('.ui-toast-region')
      const button = containerRef.current?.querySelector(
        '.practice-start-button'
      )
      // The toast mounts with the same render; its height settles a frame on.
      if (!region || !button) {
        tries += 1
        if (tries < 10) frame = window.requestAnimationFrame(keepAbove)
        return
      }
      const stack = region.getBoundingClientRect()
      const target = button.getBoundingClientRect()
      const gap = parseFloat(getComputedStyle(region).rowGap) || 0
      const sideBySide =
        target.right <= stack.left || target.left >= stack.right
      const overlap = target.bottom + gap - stack.top
      if (sideBySide || overlap <= 0) return
      const smooth =
        window.matchMedia?.('(prefers-reduced-motion: no-preference)')
          .matches === true
      window.scrollBy({ top: overlap, behavior: smooth ? 'smooth' : 'auto' })
    }
    frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(keepAbove)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [containerRef, isToastShown])
}
