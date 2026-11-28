import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

function getStorage() {
  const {
    R2_ACCESS_KEY_ID,
    R2_ENDPOINT,
    R2_SECRET_ACCESS_KEY,
    R2_SPEECH_RENDER_BUCKET_NAME: bucket,
  } = process.env;
  if (!(R2_ACCESS_KEY_ID && R2_ENDPOINT && R2_SECRET_ACCESS_KEY && bucket)) {
    throw new Error('Private speech render storage is not configured');
  }
  if (
    bucket === process.env.R2_BUCKET_NAME ||
    bucket === process.env.R2_SPEECH_API_BUCKET_NAME
  ) {
    throw new Error('Speech renders require a private bucket');
  }

  return {
    bucket,
    client: new S3Client({
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
      endpoint: R2_ENDPOINT,
      region: 'auto',
    }),
  };
}

export async function putRenderAudio(
  key: string,
  body: Uint8Array,
  contentType: string,
) {
  const { client, bucket } = getStorage();
  await client.send(
    new PutObjectCommand({
      Body: body,
      Bucket: bucket,
      ContentType: contentType,
      Key: key,
    }),
  );
}

export async function getRenderAudio(key: string): Promise<Uint8Array> {
  const { client, bucket } = getStorage();
  const { Body } = await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key }),
  );
  if (!Body) throw new Error('Speech render segment is missing');
  return Body.transformToByteArray();
}

export function signRenderDownload(key: string): Promise<string> {
  const { client, bucket } = getStorage();
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: 'attachment; filename="speech.mp3"',
    }),
    { expiresIn: 300 },
  );
}
