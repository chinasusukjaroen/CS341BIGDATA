import { Router } from 'express';
import { createUploadUrl, getUploadConfig } from '../controllers/upload.controller.js';

export const uploadRouter = Router();

uploadRouter.get('/upload-config', getUploadConfig);
uploadRouter.post('/upload-url', createUploadUrl);
