import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { mp3DurationMs } from './passageAudio.js'

/**
 * #1368: asks the audio bucket whether a listening key was already made, so
 * a run whose list is behind the bucket does not pay for it again. The
 * making role may read audio/listening/* but not list the bucket, so a
 * missing object answers 403 as well as 404: both mean "make it". The
 * playing time is read from the stored mp3. A dev tool; out of the build.
 */
export type StoredListeningAudio = (
  key: string
) => Promise<{ durationMs: number } | null>

const isMissing = (error: unknown): boolean => {
  const status = (error as { $metadata?: { httpStatusCode?: number } })
    ?.$metadata?.httpStatusCode
  const name = (error as { name?: string })?.name
  return (
    status === 403 ||
    status === 404 ||
    name === 'NotFound' ||
    name === 'NoSuchKey' ||
    name === 'AccessDenied'
  )
}

export const s3StoredListeningAudio = (
  bucket: string,
  // the bucket's own region comes from AWS_REGION; only Polly is pinned
  client: Pick<S3Client, 'send'> = new S3Client({})
): StoredListeningAudio => {
  return async (key) => {
    try {
      const object = await client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: `audio/listening/${key}.mp3`
        })
      )
      if (!object.Body) return null
      return {
        durationMs: mp3DurationMs(await object.Body.transformToByteArray())
      }
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  }
}
