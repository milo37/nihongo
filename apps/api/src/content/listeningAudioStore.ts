import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'

/**
 * #1368: reads a listening mp3 from the private audio bucket for the
 * member-only audio route. The API's role may read audio/listening/* only;
 * the files are on no public path. A Range header is passed through so iOS
 * Safari can play and seek (206).
 */
export type ListeningAudioObject = {
  readonly body: ReadableStream<Uint8Array>
  readonly contentLength: number | undefined
  readonly contentRange: string | undefined
}

export type ListeningAudioStore = (
  key: string,
  range: string | undefined
) => Promise<ListeningAudioObject | 'MISSING' | 'RANGE_NOT_SATISFIABLE'>

const statusOf = (error: unknown): number | undefined =>
  (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
    ?.httpStatusCode

export const listeningAudioObjectKey = (key: string): string =>
  `audio/listening/${key}.mp3`

export const s3ListeningAudioStore = (
  bucket: string,
  client: Pick<S3Client, 'send'> = new S3Client({})
): ListeningAudioStore => {
  return async (key, range) => {
    try {
      const result = await client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: listeningAudioObjectKey(key),
          ...(range === undefined ? {} : { Range: range })
        })
      )
      if (!result.Body) return 'MISSING'
      return {
        body: result.Body.transformToWebStream(),
        contentLength: result.ContentLength,
        contentRange: result.ContentRange
      }
    } catch (error: unknown) {
      const status = statusOf(error)
      if (status === 416) return 'RANGE_NOT_SATISFIABLE'
      if (status === 403 || status === 404) return 'MISSING'
      throw error
    }
  }
}
