import { ApiError } from '../middlewares/errorHandler.js';
import { requestUpload, uploadConfig } from '../services/upload.service.js';

const counts = new Map();

export function getUploadConfig(req, res) {
  res.set('Cache-Control', 'no-store').json({ status: 'success', data: uploadConfig });
}

export async function createUploadUrl(req, res) {
  if (!req.is('application/json')) throw new ApiError(415, 'Send file metadata as application/json.');
  const now = performance.now();
  for (const [ip, window] of counts) {
    if (window.until <= now) counts.delete(ip);
  }
  const window = counts.get(req.ip) ?? { requests: 0, until: now + 60000 };
  if (window.requests >= 30) {
    res.set('Retry-After', String(Math.ceil((window.until - now) / 1000)));
    throw new ApiError(429, 'Too many upload requests. Wait a moment before trying again.');
  }
  window.requests++;
  counts.set(req.ip, window);

  const data = await requestUpload(req.body, req.get('Idempotency-Key'));
  res.set('Cache-Control', 'no-store').json({ status: 'success', data });
}
