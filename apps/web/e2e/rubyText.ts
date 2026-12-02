import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

/**
 * #1413: graded screens show readings by default. The readings are
 * aria-hidden, so a heading is named by its text alone, but Playwright's
 * name computation treats <ruby> as a block and adds spaces around it
 * (「 川 」の). Match the exact text, allowing only that extra space.
 */
export const rubyName = (text: string): RegExp =>
  new RegExp(
    `^${Array.from(text, (point) =>
      point.trim() ? point.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') : ''
    )
      .filter(Boolean)
      .join('\\s*')}$`,
    'u'
  )

/** The text of a block with readings, the <rt> readings left out. */
export const expectTextWithoutRuby = async (
  block: Locator,
  text: string
): Promise<void> => {
  await expect(block).toBeVisible()
  await expect
    .poll(() =>
      block.evaluate((node) => {
        const copy = node.cloneNode(true) as Element
        copy.querySelectorAll('rt').forEach((rt) => rt.remove())
        return copy.textContent?.trim()
      })
    )
    .toBe(text)
}
