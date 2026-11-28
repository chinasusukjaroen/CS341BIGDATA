import { missingAwsConfig } from '../config/env.js';
import { ApiError } from '../middlewares/errorHandler.js';

export function getPipelineStatus(req, res, next) {
  const missingConfiguration = missingAwsConfig('STATE_MACHINE_ARN');
  next(new ApiError(501, 'Pipeline status API is not implemented.', { missingConfiguration }));
}
