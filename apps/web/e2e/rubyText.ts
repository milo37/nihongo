import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

/**
 * #1413: graded screens show readings by default, so a question heading's
 * accessible name carries its <rt> readings. Check the heading by its text
 * without them, the question text as written.
 */
export const expectTextWithoutRuby = async (
  heading: Locator,
  text: string
): Promise<void> => {
  await expect(heading).toBeVisible()
  await expect
    .poll(() =>
      heading.evaluate((node) => {
        const copy = node.cloneNode(true) as Element
        copy.querySelectorAll('rt').forEach((rt) => rt.remove())
        return copy.textContent?.trim()
      })
    )
    .toBe(text)
}
