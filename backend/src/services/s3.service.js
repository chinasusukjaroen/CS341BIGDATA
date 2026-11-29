import { GetObjectCommand } from '@aws-sdk/client-s3';
import { s3 } from '../config/aws.js';
import { env, missingAwsConfig } from '../config/env.js';
import { ApiError } from '../middlewares/errorHandler.js';

const maxBytes = 32 * 1024 * 1024;
const prefix = env.S3_ANALYSIS_PREFIX.replace(/\/+$/, '');

export function analysisKey(path) {
  return `${prefix}/${path}`;
}

export async function readAnalysisJson(path) {
  const missingConfiguration = missingAwsConfig('S3_BUCKET_NAME');
  if (missingConfiguration.length) {
    throw new ApiError(503, 'Configure AWS before loading analytics.', { missingConfiguration });
  }
  const isSafe = (value) => value.split('/').every(part => part && part !== '.' && part !== '..' && !/[\\\u0000-\u001f]/.test(part));
  if (!isSafe(prefix)) throw new ApiError(503, 'Configure a valid S3 analytics prefix.');
  if (!isSafe(path) || !path.endsWith('.json')) throw new Error('Invalid internal analytics path.');

  const signal = AbortSignal.timeout(8000);
  let body;
  const abortBody = () => body?.destroy();
  try {
    const result = await s3.send(new GetObjectCommand({
      Bucket: env.S3_BUCKET_NAME,
      Key: analysisKey(path),
    }), { abortSignal: signal });
    body = result.Body;
    if (!body || !Number.isSafeInteger(result.ContentLength) || result.ContentLength < 0 || result.ContentLength > maxBytes) {
      throw new ApiError(502, 'An analytics file is missing a valid size or exceeds the size limit.');
    }
    signal.addEventListener('abort', abortBody, { once: true });
    signal.throwIfAborted();
    const text = await body.transformToString();
    signal.throwIfAborted();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new ApiError(502, 'An analytics file exceeds the size limit.');
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (signal.aborted || ['TimeoutError', 'AbortError', 'ETIMEDOUT'].includes(error.name) || error.code === 'ETIMEDOUT') {
      throw new ApiError(504, 'Analytics storage timed out. Try again.');
    }
    if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) {
      throw new ApiError(404, 'The requested analytics file has not been published.');
    }
    if (['CredentialsProviderError', 'ExpiredToken', 'ExpiredTokenException', 'InvalidAccessKeyId',
      'InvalidToken', 'UnrecognizedClientException', 'SignatureDoesNotMatch'].includes(error.name)) {
      throw new ApiError(503, 'AWS credentials are unavailable or invalid. Check the configured credentials.');
    }
    if (error.$metadata?.httpStatusCode === 403 || error.name === 'AccessDenied') {
      throw new ApiError(502, 'Analytics storage denied read access.');
    }
    if (error instanceof SyntaxError) throw new ApiError(502, 'An analytics file contains invalid JSON.');
    throw new ApiError(502, 'Analytics storage is currently unavailable.');
  } finally {
    signal.removeEventListener('abort', abortBody);
    body?.destroy();
  }
}
