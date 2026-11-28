import { missingAwsConfig } from '../config/env.js';
import { ApiError } from '../middlewares/errorHandler.js';

export function getAnalytics(req, res, next) {
  const missingConfiguration = missingAwsConfig('S3_BUCKET_NAME');
  next(new ApiError(501, 'Analytics API is not implemented.', { missingConfiguration }));
}
