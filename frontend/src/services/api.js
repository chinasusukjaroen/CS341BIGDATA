import axios from 'axios';

export const api = axios.create({ baseURL: '/api', timeout: 5000 });

export async function checkHealth(signal) {
  const { data } = await api.get('/health', { signal });
  return data?.status === 'success';
}
