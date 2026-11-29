import { Router } from 'express';
import { ApiError } from '../middlewares/errorHandler.js';
import { importDataset, importSources } from '../services/ingestion.service.js';

export const importRouter = Router();
let windowEnds = 0;
let requests = 0;

importRouter.get('/sources', (req, res) => {
  res.set('Cache-Control', 'no-store').json({ status: 'success', data: importSources() });
});

importRouter.post('/', async (req, res) => {
  if (!req.is('application/json')) throw new ApiError(415, 'Send the dataset year as application/json.');
  const now = performance.now();
  if (now >= windowEnds) {
    windowEnds = now + 60000;
    requests = 0;
  }
  if (requests >= 12) {
    res.set('Retry-After', String(Math.ceil((windowEnds - now) / 1000)));
    throw new ApiError(429, 'Too many import requests. Wait before trying again.');
  }
  requests++;
  const data = await importDataset(req.body, undefined, req.get('Idempotency-Key'));
  res.set('Cache-Control', 'no-store').json({ status: 'success', data });
});
