import { env } from './env.js';
import { S3Client } from '@aws-sdk/client-s3';
import { SFNClient } from '@aws-sdk/client-sfn';

export const s3 = new S3Client({ region: env.AWS_REGION });
export const stepFunctions = new SFNClient({ region: env.AWS_REGION });
