import axios from 'axios';
import { api } from './api.js';

const storage = axios.create({ withCredentials: false, xsrfCookieName: null, timeout: 120000 });

export async function fetchUploadConfig(signal) {
  const { data } = await api.get('/upload-config', { signal });
  return data.data;
}

export async function requestUploadUrl(file, year, sha256, attemptId, signal) {
  const { data } = await api.post('/upload-url', {
    fileName: file.name,
    fileSize: file.size,
    contentType: file.type,
    year: Number(year),
    sha256,
  }, { headers: { 'Idempotency-Key': attemptId }, signal, timeout: 20000 });
  return data.data;
}

export async function sendFile(request, file, signal, onUploadProgress) {
  await storage.put(request.uploadUrl, file, { headers: request.headers, signal, onUploadProgress });
}
