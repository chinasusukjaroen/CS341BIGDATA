import { randomUUID } from 'node:crypto';
import { env, missingAwsConfig } from '../config/env.js';
import { ApiError } from '../middlewares/errorHandler.js';

const incomingPrefix = 'incoming/pm25';
export const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function ingestionAttempt(value) {
  if (value === undefined) return randomUUID();
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) {
    throw new ApiError(400, 'Idempotency-Key must be a version 4 UUID.');
  }
  return value;
}

export const attemptKey = (year, filename, attempt) => `${incomingPrefix}/year=${year}/${attempt}__${filename}`;

export function requireIncomingConfig() {
  const missingConfiguration = missingAwsConfig('S3_BUCKET_NAME');
  if (missingConfiguration.length) {
    throw new ApiError(503, 'Configure AWS before ingesting files.', { missingConfiguration });
  }
  // Existing .env files may still contain the incoming root.
  if (![incomingPrefix, 'incoming'].includes(env.S3_INCOMING_PREFIX.replace(/\/+$/, ''))
    || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(env.S3_BUCKET_NAME)) {
    throw new ApiError(503, 'Check the bucket name and incoming prefix in the AWS configuration.');
  }
  if (!env.pipelineIngestionReady) {
    throw new ApiError(503, 'Deploy and verify the compatible data pipeline before enabling ingestion.', { code: 'PIPELINE_NOT_READY' });
  }
}

export function provenance({ method, year, sourceName, sourceUrl, fileName, fileSize, sha256, ingestedAt, signedAt, ingestionId, objectKey }) {
  return {
    'ingestion-method': method, 'dataset-year': String(year), 'source-name': sourceName,
    ...(sourceUrl ? { 'source-url': sourceUrl } : {}),
    'original-filename': encodeURIComponent(fileName), 'file-size-bytes': String(fileSize),
    sha256, ...(ingestedAt ? { 'ingested-at': ingestedAt } : { 'signed-at': signedAt }), 'ingestion-id': ingestionId,
    'batch-id': String(year), 's3-object-key': encodeURIComponent(objectKey),
  };
}
