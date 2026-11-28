import { Router } from 'express';
import { getPipelineStatus } from '../controllers/pipeline.controller.js';

export const pipelineRouter = Router();

pipelineRouter.get('/status/:batchId', getPipelineStatus);
