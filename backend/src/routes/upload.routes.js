import { Router } from 'express';
import { createUploadUrl } from '../controllers/upload.controller.js';

export const uploadRouter = Router();

uploadRouter.post('/upload-url', createUploadUrl);
