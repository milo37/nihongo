import { z } from 'zod'

/**
 * #1182: one ruby group over the passage. start and length count code points
 * (Array.from) of the passage exactly as sent, line breaks included. The API
 * sends groups in order, inside the passage and without a space or line
 * break (apps/api passageFurigana.ts); the web bundle skips that check.
 *
 * JLP-1006: its own module so light routes (list previews, the login page)
 * do not pull the question detail contract.
 */
export const furiganaSegmentSchema = z
  .object({
    start: z.number().int().min(0),
    length: z.number().int().min(1),
    reading: z.string().regex(/^[ぁ-ゖー]+$/u)
  })
  .strict()

export type FuriganaSegment = z.infer<typeof furiganaSegmentSchema>
