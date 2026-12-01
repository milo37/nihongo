import { useEffect, useState } from 'react'
import type { RefObject } from 'react'

/** True once the passage has scrolled fully out of view (one-column layout). */
export const usePassageOutOfView = (
  passageRef: RefObject<HTMLElement | null>,
  hasPassage: boolean
): boolean => {
  const [isOut, setOut] = useState(false)
  useEffect(() => {
    const passage = passageRef.current
    if (!hasPassage || !passage || typeof IntersectionObserver === 'undefined')
      return
    // Only scrolling counts: a push slide (JLP-870) moves the passage off
    // to the side, which is not scrolling past it.
    // JLP-1012: on phones the top bar sticks, so the view starts below it;
    // the passage counts as gone once it slides under the bar.
    const header = document.querySelector('.study-session-header')
    const barHeight =
      header && getComputedStyle(header).position === 'sticky'
        ? Math.round(header.getBoundingClientRect().height)
        : 0
    const observer = new IntersectionObserver(
      ([entry]) => {
        const box = entry?.boundingClientRect
        const view = entry?.rootBounds
        setOut(
          box && view ? box.bottom <= view.top || box.top >= view.bottom : false
        )
      },
      { rootMargin: `${-barHeight}px 0px 0px 0px` }
    )
    observer.observe(passage)
    return () => {
      observer.disconnect()
      setOut(false)
    }
  }, [hasPassage, passageRef])
  return isOut
}
