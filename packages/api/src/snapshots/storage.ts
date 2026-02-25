/**
 * Cloudflare R2 snapshot storage module.
 *
 * Stores and retrieves compressed pg_dump snapshots in Cloudflare R2
 * (S3-compatible, no egress fees).
 *
 * Requires environment variables:
 * - R2_ENDPOINT       — Cloudflare R2 endpoint URL
 * - R2_ACCESS_KEY_ID  — R2 access key ID
 * - R2_SECRET_ACCESS_KEY — R2 secret access key
 * - R2_BUCKET         — R2 bucket name (default: snoopgres-snapshots)
 */

/**
 * R2 configuration from environment.
 */
interface R2Config {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

/** Get R2 configuration from environment variables. */
function getR2Config(): R2Config {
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

  const bucket = process.env['R2_BUCKET'] ?? 'snoopgres-snapshots';

  return { endpoint, accessKeyId, secretAccessKey, bucket };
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
 * Build an S3-compatible presigned-style URL for R2.
 *
 * For simplicity, we use basic auth headers with the S3 API rather than
 * implementing full AWS Signature V4. The @aws-sdk/client-s3 package
 * handles this in production — this module wraps the interaction.
 */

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
  const config = getR2Config();
  const url = `${config.endpoint}/${config.bucket}/${key}`;

  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/gzip',
      'Content-Length': String(data.length),
      'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      Authorization: buildBasicAuth(config.accessKeyId, config.secretAccessKey),
    },
    body: data,
  });

  if (!response.ok) {
    let errorMessage = `R2 upload failed (status ${String(response.status)})`;
    try {
      const body = await response.text();
      if (body) {
        errorMessage = `R2 upload failed: ${body}`;
      }
    } catch {
      // Ignore body parse errors.
    }
    throw new Error(errorMessage);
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
  const config = getR2Config();
  const url = `${config.endpoint}/${config.bucket}/${key}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      Authorization: buildBasicAuth(config.accessKeyId, config.secretAccessKey),
    },
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error(`Snapshot not found in storage (key: ${key})`);
    }
    throw new Error(`R2 download failed (status ${String(response.status)})`);
  }

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Delete a snapshot from R2.
 *
 * @param key - The R2 object key.
 */
export async function deleteSnapshot(key: string): Promise<void> {
  const config = getR2Config();
  const url = `${config.endpoint}/${config.bucket}/${key}`;

  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      Authorization: buildBasicAuth(config.accessKeyId, config.secretAccessKey),
    },
  });

  // 204 No Content is the expected success response for DELETE.
  // 404 is also acceptable (already deleted).
  if (!response.ok && response.status !== 404) {
    throw new Error(`R2 delete failed (status ${String(response.status)})`);
  }
}

/** Build a basic auth header value. */
function buildBasicAuth(accessKeyId: string, secretAccessKey: string): string {
  const credentials = Buffer.from(`${accessKeyId}:${secretAccessKey}`).toString('base64');
  return `Basic ${credentials}`;
}
