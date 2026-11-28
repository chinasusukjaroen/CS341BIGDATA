import { fileURLToPath } from 'node:url';
import express from 'express';
import { env } from './config/env.js';
import { ApiError, errorHandler } from './middlewares/errorHandler.js';
import { analyticsRouter } from './routes/analytics.routes.js';
import { importRouter } from './routes/import.routes.js';
import { pipelineRouter } from './routes/pipeline.routes.js';
import { uploadRouter } from './routes/upload.routes.js';

const dist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
const api = express.Router();

export const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const started = performance.now();
  res.once('finish', () => {
    const elapsed = Math.round(performance.now() - started);
    console.info(`${req.method} ${res.statusCode} ${elapsed}ms`);
  });
  next();
});

api.use(express.json());
api.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store').json({
    status: 'success',
    message: 'PM2.5 Backend is running',
  });
});
api.use('/analytics', analyticsRouter);
api.use('/import', importRouter);
api.use(uploadRouter);
api.use('/pipeline', pipelineRouter);
api.use((req, res, next) => next(new ApiError(404, 'API endpoint not found.')));
app.use('/api', api);

if (env.nodeEnv === 'production') {
  app.use(express.static(dist));
  app.get('/{*path}', (req, res, next) => {
    if (!req.accepts('html')) return next();
    res.sendFile('index.html', { root: dist });
  });
}

app.use((req, res, next) => next(new ApiError(404, 'Route not found.')));
app.use(errorHandler);
