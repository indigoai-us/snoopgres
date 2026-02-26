/**
 * Cloudflare R2 snapshot storage module.
 *
 * Stores and retrieves compressed pg_dump snapshots in Cloudflare R2
 * (S3-compatible, no egress fees).
 *
 * Uses @aws-sdk/client-s3 for proper AWS Signature V4 authentication.
 *
 * Requires environment variables:
 * - R2_ENDPOINT         — Cloudflare R2 endpoint URL
 * - R2_ACCESS_KEY_ID    — R2 access key ID
 * - R2_SECRET_ACCESS_KEY — R2 secret access key
 * - R2_BUCKET           — R2 bucket name (default: snoopgres-snapshots)
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';

let s3Client: S3Client | null = null;

/** Get or create the singleton S3 client configured for R2. */
function getClient(): S3Client {
  if (s3Client) return s3Client;

  const endpoint = process.env['R2_ENDPOINT'];
  if (!endpoint) {
    throw new Error('R2_ENDPOINT environment variable is required for snapshot storage');
  }

  const accessKeyId = process.env['R2_ACCESS_KEY_ID'];
  if (!accessKeyId) {
    throw new Error('R2_ACCESS_KEY_ID environment variable is required for snapshot storage');
  }

  const secretAccessKey = process.env['R2_SECRET_ACCESS_KEY'];
  if (!secretAccessKey) {
    throw new Error('R2_SECRET_ACCESS_KEY environment variable is required for snapshot storage');
  }

  s3Client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return s3Client;
}

/** Get the bucket name from environment. */
function getBucket(): string {
  return process.env['R2_BUCKET_NAME'] ?? process.env['R2_BUCKET'] ?? 'snoopgres-snapshots';
}

/**
 * Generate the R2 object key for a snapshot.
 *
 * Key format: snapshots/{userId}/{databaseName}/{snapshotId}.sql.gz
 */
export function snapshotKey(
  userId: number,
  databaseName: string,
  snapshotId: string,
): string {
  return `snapshots/${String(userId)}/${databaseName}/${snapshotId}.sql.gz`;
}

/**
 * Upload a snapshot buffer to R2.
 *
 * @param key  - The R2 object key.
 * @param data - The gzipped pg_dump data.
 * @returns The size in bytes of the uploaded data.
 */
export async function uploadSnapshot(
  key: string,
  data: Buffer,
): Promise<number> {
  const client = getClient();

  try {
    await client.send(
      new PutObjectCommand({
        Bucket: getBucket(),
        Key: key,
        Body: data,
        ContentType: 'application/gzip',
      }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    throw new Error(`R2 upload failed: ${message}`);
  }

  return data.length;
}

/**
 * Download a snapshot from R2.
 *
 * @param key - The R2 object key.
 * @returns The gzipped pg_dump data as a Buffer.
 */
export async function downloadSnapshot(key: string): Promise<Buffer> {
  const client = getClient();

  try {
    const response = await client.send(
      new GetObjectCommand({
        Bucket: getBucket(),
        Key: key,
      }),
    );

    if (!response.Body) {
      throw new Error('Empty response body from R2');
    }

    const chunks: Uint8Array[] = [];
    for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    if (message.includes('NoSuchKey') || message.includes('404')) {
      throw new Error(`Snapshot not found in storage (key: ${key})`);
    }
    throw new Error(`R2 download failed: ${message}`);
  }
}

/**
 * Delete a snapshot from R2.
 *
 * @param key - The R2 object key.
 */
export async function deleteSnapshot(key: string): Promise<void> {
  const client = getClient();

  try {
    await client.send(
      new DeleteObjectCommand({
        Bucket: getBucket(),
        Key: key,
      }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    // Ignore "not found" on delete — already gone.
    if (!message.includes('NoSuchKey') && !message.includes('404')) {
      throw new Error(`R2 delete failed: ${message}`);
    }
  }
}
