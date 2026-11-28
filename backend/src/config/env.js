import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const { error } = dotenv.config({
  path: fileURLToPath(new URL('../../../.env', import.meta.url)),
  quiet: true,
});

if (error && error.code !== 'ENOENT') {
  throw new Error('Unable to read the root .env file.');
}

const read = (name) => process.env[name]?.trim() || undefined;

function integer(name, fallback, max, min = 1) {
  const value = read(name) ?? String(fallback);
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  }
  return Number(value);
}

const nodeEnv = process.argv.includes('--production')
  ? 'production'
  : read('NODE_ENV') ?? 'development';

if (!['development', 'production', 'test'].includes(nodeEnv)) {
  throw new Error('NODE_ENV must be development, production, or test.');
}
process.env.NODE_ENV = nodeEnv;

for (const name of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE']) {
  if (!read(name)) delete process.env[name];
}

const stateMachineArn = read('STATE_MACHINE_ARN');
const ingestionReady = read('PIPELINE_INGESTION_READY') ?? 'false';
if (!['true', 'false'].includes(ingestionReady)) throw new Error('PIPELINE_INGESTION_READY must be true or false.');

export const env = {
  nodeEnv,
  port: integer('PORT', 3000, 65535),
  AWS_REGION: read('AWS_REGION'),
  S3_BUCKET_NAME: read('S3_BUCKET_NAME'),
  S3_INCOMING_PREFIX: read('S3_INCOMING_PREFIX') ?? 'incoming/pm25/',
  S3_ANALYSIS_PREFIX: read('S3_ANALYSIS_PREFIX') ?? 'analytics/',
  analyticsCacheTtl: integer('ANALYTICS_CACHE_TTL_SECONDS', 30, 3600, 0) * 1000,
  STATE_MACHINE_ARN: /^arn:[\w-]+:states:[\w-]+:\d{12}:stateMachine:[^\s:]+(?::[^\s:]+)?$/.test(stateMachineArn ?? '')
    ? stateMachineArn
    : undefined,
  presignedUrlExpiration: integer('PRESIGNED_URL_EXPIRATION', 300, 604800),
  maxUploadSizeMb: integer('MAX_UPLOAD_SIZE_MB', 10, 50),
  datasetDownloadTimeoutMs: integer('DATASET_DOWNLOAD_TIMEOUT_MS', 20000, 60000, 1000),
  maxDatasetDownloadSizeMb: integer('MAX_DATASET_DOWNLOAD_SIZE_MB', 5, 20),
  pipelineIngestionReady: ingestionReady === 'true',
};

export function missingAwsConfig(...resources) {
  return ['AWS_REGION', ...resources].filter((name) => !env[name]);
}

export function warnAboutAwsConfig() {
  const missing = missingAwsConfig('S3_BUCKET_NAME', 'STATE_MACHINE_ARN');
  if (missing.length) {
    console.warn(`AWS setup incomplete. Set valid values for ${missing.join(', ')} in the root .env file. Health check is available.`);
  }
  if (Boolean(read('AWS_ACCESS_KEY_ID')) !== Boolean(read('AWS_SECRET_ACCESS_KEY'))
    || (read('AWS_SESSION_TOKEN') && !read('AWS_ACCESS_KEY_ID'))) {
    console.warn('AWS credentials are incomplete. Supply the access key pair and any required session token, or use an AWS CLI profile.');
  }
}
