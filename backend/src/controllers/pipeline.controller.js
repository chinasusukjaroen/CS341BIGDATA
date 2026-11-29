import { ApiError } from '../middlewares/errorHandler.js';
import { awsError, pipeline } from '../services/pipeline.service.js';

let calls = 0;
let resetAt = 0;

function handler(fields, read) {
  return async (req, res) => {
    const now = Date.now();
    if (now >= resetAt) {
      resetAt = now + 60000;
      calls = 0;
    }
    if (calls++ >= 90) {
      res.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
      throw new ApiError(429, 'Too many monitoring requests. Try again shortly.');
    }
    if (Object.keys(req.query).some(key => !fields.includes(key))) {
      throw new ApiError(400, 'Invalid monitoring query parameters.');
    }
    try {
      const data = await read(req);
      res.set('Cache-Control', 'no-store').json({ status: 'success', data });
    } catch (error) {
      throw awsError(error);
    }
  };
}

export const getPipelineStatus = handler(['objectKey'], req => pipeline.getStatus(req.params.ingestionId, req.query.objectKey));
export const getPipelineExecution = handler([], req => pipeline.getDetails(req.params.executionId));
export const listPipelineExecutions = handler(['limit', 'nextToken', 'status', 'year', 'ingestionMethod', 'refresh'], req => pipeline.list(req.query));
