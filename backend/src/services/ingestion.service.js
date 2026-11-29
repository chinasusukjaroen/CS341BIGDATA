import { createHash } from 'node:crypto';
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { s3 } from '../config/aws.js';
import { getDatasetSource, getDatasetSources } from '../config/datasetSources.js';
import { ApiError } from '../middlewares/errorHandler.js';
import { checkWorkbook, downloadDataset } from './datasetDownload.service.js';
import { attemptKey, ingestionAttempt, provenance, requireIncomingConfig, xlsxMime } from './incoming.service.js';

const activeYears = new Set();
const availability = new Map();
const awsStatus = error => error.$metadata?.httpStatusCode;

async function storeDataset(source, bytes, ingestionId) {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const checksum = Buffer.from(sha256, 'hex').toString('base64');
  const objectKey = attemptKey(source.year, source.fileName, ingestionId);
  const metadata = provenance({
    method: 'automated', ...source, fileSize: bytes.length, sha256, objectKey, ingestionId,
    ingestedAt: new Date().toISOString(),
  });
  const stored = ingestedAt => ({
    ...source, fileSize: bytes.length, sha256, objectKey, ingestionMethod: 'automated', batchId: String(source.year),
    ingestionId, ingestedAt, ingestionStatus: 'stored', pipelineStatus: 'awaiting_execution',
  });

  try {
    const response = await s3.send(new PutObjectCommand({
      Bucket: env.S3_BUCKET_NAME, Key: objectKey, Body: bytes, ContentType: xlsxMime, ContentLength: bytes.length,
      IfNoneMatch: '*', ChecksumSHA256: checksum, Metadata: metadata,
    }), { abortSignal: AbortSignal.timeout(10000) });
    if (!(response.$metadata?.httpStatusCode >= 200 && response.$metadata?.httpStatusCode < 300)) {
      throw new Error('S3 did not confirm the put.');
    }
    return stored(metadata['ingested-at']);
  } catch (error) {
    if (['CredentialsProviderError', 'ExpiredToken', 'ExpiredTokenException', 'InvalidAccessKeyId',
      'InvalidToken', 'SignatureDoesNotMatch', 'RequestExpired', 'TokenRefreshRequired'].includes(error.name)) {
      throw new ApiError(503, 'AWS credentials are unavailable or expired. Refresh the AWS session.');
    }
    if (awsStatus(error) === 403 || error.name === 'AccessDenied') {
      throw new ApiError(503, 'S3 permissions do not allow writing ingestion objects.');
    }
    if (awsStatus(error) >= 400 && awsStatus(error) < 500 && ![409, 412].includes(awsStatus(error))) {
      throw new ApiError(502, 'S3 rejected the upload.');
    }

    // Inspect only this request’s key. The checksum proves delivery of this attempt.
    const existing = await s3.send(new HeadObjectCommand({
      Bucket: env.S3_BUCKET_NAME, Key: objectKey, ChecksumMode: 'ENABLED',
    }), { abortSignal: AbortSignal.timeout(7000) }).catch(() => null);
    if (existing?.Metadata?.['ingestion-id'] === ingestionId
      && existing.Metadata['ingestion-method'] === 'automated'
      && existing.ChecksumSHA256 === checksum && existing.ChecksumType !== 'COMPOSITE') {
      return stored(existing.Metadata['ingested-at'] ?? null);
    }
    if (existing) throw new ApiError(409, 'This attempt already stored different bytes. Start a new import to submit the new file.', { code: 'ATTEMPT_CONFLICT' });
    throw new ApiError(503, 'S3 did not confirm the upload. Retry this attempt to keep the same object key.', {
      code: 'UNKNOWN_UPLOAD_OUTCOME', objectKey,
    });
  }
}

export function importSources() {
  return getDatasetSources().map(source => ({ ...source, availability: availability.get(source.year) ?? 'not_checked' }));
}

export async function importDataset(body, downloader = downloadDataset, idempotencyKey) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'year')) {
    throw new ApiError(400, 'Supply only the dataset year.');
  }
  const source = getDatasetSource(body.year);
  const attempt = ingestionAttempt(idempotencyKey);
  requireIncomingConfig();
  if (activeYears.size >= 2 || activeYears.has(source.year)) {
    throw new ApiError(409, 'An import is already in progress. Wait before retrying.', { code: 'IMPORT_IN_PROGRESS' });
  }
  activeYears.add(source.year);
  try {
    let bytes;
    try {
      bytes = await downloader(source);
      checkWorkbook(bytes);
      availability.set(source.year, 'verified');
    } catch (error) {
      availability.set(source.year, 'unavailable');
      throw error;
    }
    return await storeDataset(source, bytes, attempt);
  } finally {
    activeYears.delete(source.year);
  }
}
