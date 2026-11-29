import { api } from './api.js';

export async function getAnalytics(endpoint, params, signal) {
  const { data } = await api.get(`/analytics/${endpoint}`, { params, signal, timeout: 30000 });
  return data;
}
