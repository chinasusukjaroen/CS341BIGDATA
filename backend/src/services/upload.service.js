import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { s3 } from '../config/aws.js';
import { env } from '../config/env.js';
import { ApiError } from '../middlewares/errorHandler.js';
import { attemptKey, ingestionAttempt, provenance, requireIncomingConfig, xlsxMime } from './incoming.service.js';

const pending = new Map();

export const uploadConfig = {
  extension: '.xlsx',
  acceptedContentTypes: [xlsxMime, 'application/octet-stream', ''],
  maxFileSizeBytes: env.maxUploadSizeMb * 1024 * 1024,
};

function validateUpload(body) {
  const keys = ['fileName', 'fileSize', 'contentType', 'year', 'sha256'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !keys.includes(key))) {
    throw new ApiError(400, 'Supply fileName, fileSize, contentType, and an optional dataset year.');
  }
  const { fileName, fileSize, year, contentType = '', sha256 } = body;
  if (typeof fileName !== 'string' || !fileName.trim() || Buffer.byteLength(fileName, 'utf8') > 180
    || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()\-]*$/u.test(fileName) || fileName.includes('..')) {
    throw new ApiError(400, 'Use a filename with letters, numbers, spaces, dots, hyphens, underscores, or parentheses.');
  }
  if (!fileName.toLowerCase().endsWith(uploadConfig.extension)) {
    throw new ApiError(415, 'Select an Excel .xlsx file.');
  }
  if (!uploadConfig.acceptedContentTypes.includes(contentType)) {
    throw new ApiError(415, 'The file type does not match an Excel .xlsx file.');
  }
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0) {
    throw new ApiError(400, 'File size must be a positive integer.');
  }
  if (fileSize > uploadConfig.maxFileSizeBytes) {
    throw new ApiError(413, `The file exceeds the ${env.maxUploadSizeMb} MiB upload limit.`);
  }
  const years = [...new Set(fileName.slice(0, -5).match(/(?<!\d)20\d{2}(?!\d)/g))];
  const datasetYear = year ?? (years.length === 1 ? Number(years[0]) : undefined);
  if (!Number.isInteger(datasetYear) || datasetYear < 2000 || datasetYear > 2099) {
    throw new ApiError(400, 'Select the dataset year between 2000 and 2099.');
  }
  if (sha256 !== undefined && (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256))) {
    throw new ApiError(400, 'Supply a valid SHA-256 checksum.');
  }
  return { fileName, fileSize, datasetYear, sha256 };
}

async function signUpload(objectKey, uploadId, { datasetYear, fileName, fileSize, sha256 }) {
  try {
    const credentials = await s3.config.credentials();
    const signingDate = new Date();
    const remaining = credentials.expiration
      ? Math.floor((credentials.expiration.getTime() - signingDate.getTime()) / 1000) - 5
      : Infinity;
    const expiresIn = Math.min(env.presignedUrlExpiration, 900, remaining);
    if (expiresIn < 1) throw new ApiError(503, 'AWS credentials are expiring. Refresh the AWS session and try again.');
    const metadata = sha256 ? provenance({
      method: 'manual', year: datasetYear, sourceName: 'User-provided file (unverified source)', fileName, fileSize,
      sha256, objectKey, ingestionId: uploadId, signedAt: signingDate.toISOString(),
    }) : null;
    const checksum = sha256 ? Buffer.from(sha256, 'hex').toString('base64') : undefined;
    const headers = { 'Content-Type': xlsxMime, 'If-None-Match': '*' };
    const metadataHeaders = metadata
      ? Object.fromEntries(Object.entries(metadata).map(([key, value]) => [`x-amz-meta-${key}`, value]))
      : {};
    if (sha256) Object.assign(headers, metadataHeaders, { 'x-amz-checksum-sha256': checksum });
    const uploadUrl = await getSignedUrl(s3, new PutObjectCommand({
      Bucket: env.S3_BUCKET_NAME,
      Key: objectKey,
      ContentType: xlsxMime,
      IfNoneMatch: '*',
      ...(metadata ? { Metadata: metadata, ChecksumSHA256: checksum } : {}),
    }), {
      signingDate,
      expiresIn,
      signableHeaders: new Set(['content-type', 'if-none-match']),
      unhoistableHeaders: new Set([...Object.keys(metadataHeaders), 'x-amz-checksum-sha256']),
    });

    return {
      uploadId,
      batchId: String(datasetYear),
      objectKey,
      uploadUrl,
      method: 'PUT',
      headers,
      expiresIn,
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (['CredentialsProviderError', 'ExpiredToken', 'ExpiredTokenException', 'InvalidAccessKeyId', 'InvalidToken'].includes(error.name)) {
      throw new ApiError(503, 'AWS credentials are unavailable or expired. Refresh the AWS session and try again.');
    }
    throw new ApiError(500, 'Could not create an upload URL.');
  }
}

export async function requestUpload(body, idempotencyKey) {
  const input = validateUpload(body);
  const attempt = ingestionAttempt(idempotencyKey);
  requireIncomingConfig();
  const objectKey = attemptKey(input.datasetYear, input.fileName, attempt);
  const requestKey = JSON.stringify([objectKey, input.fileSize, input.sha256]);
  if (pending.has(requestKey)) return pending.get(requestKey);
  const request = signUpload(objectKey, attempt, input).finally(() => pending.delete(requestKey));
  pending.set(requestKey, request);
  return request;
}
