import { Router } from 'express';
import { getPipelineExecution, getPipelineStatus, listPipelineExecutions } from '../controllers/pipeline.controller.js';

export const pipelineRouter = Router();

pipelineRouter.get('/status/:ingestionId', getPipelineStatus);
pipelineRouter.get('/executions', listPipelineExecutions);
pipelineRouter.get('/executions/:executionId', getPipelineExecution);
