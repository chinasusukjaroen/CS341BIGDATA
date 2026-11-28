import { api } from './api.js';

export async function fetchImportSources(signal) {
  const { data } = await api.get('/import/sources', { signal });
  return data.data;
}

export async function importDataset(year, attemptId, signal) {
  const { data } = await api.post('/import', { year }, {
    headers: { 'Idempotency-Key': attemptId }, signal, timeout: 100000,
  });
  return data.data;
}
