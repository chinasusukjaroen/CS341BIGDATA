import { api } from './api.js';

export async function fetchPipeline(selection, signal) {
  const isHistory = selection.kind === 'execution';
  const path = isHistory ? '/pipeline/executions/' + encodeURIComponent(selection.id)
    : '/pipeline/status/' + encodeURIComponent(selection.id);
  const { data } = await api.get(path, {
    params: isHistory ? undefined : { objectKey: selection.objectKey }, signal, timeout: 35000,
  });
  return data.data;
}

export async function fetchExecutionPage(params, signal) {
  const { data } = await api.get('/pipeline/executions', { params, signal, timeout: 35000 });
  return data.data;
}

const refsKey = 'pm25.pipeline.attempts.v1';
const analyticsKey = 'pm25.analytics.ready.v1';
const appliedKey = 'pm25.analytics.applied.v1';
export function readReferences() {
  try {
    const values = JSON.parse(localStorage.getItem(refsKey) ?? '[]');
    if (!Array.isArray(values)) return [];
    return values.filter(item => item && /^[a-z0-9-]{36}$/.test(item.id)
      && typeof item.objectKey === 'string' && item.objectKey.startsWith('incoming/pm25/')
      && item.objectKey.length < 320).slice(0, 15);
  } catch {
    return [];
  }
}

export function rememberReference(result, existing = []) {
  const item = {
    kind: 'ingestion', id: result.ingestionId, objectKey: result.objectKey,
    year: result.year, fileName: result.fileName, ingestionMethod: result.ingestionMethod, createdAt: result.ingestedAt,
  };
  const entries = [...existing, ...readReferences()].filter((value, index, list) =>
    value.id !== item.id && list.findIndex(other => other.id === value.id) === index);
  const values = [item, ...entries].slice(0, 15);
  try {
    localStorage.setItem(refsKey, JSON.stringify(values));
  } catch {
    // Continue monitoring in this tab if storage is unavailable.
  }
  return { values, item };
}

export function noteAnalyticsReady(result) {
  const time = Date.parse(result?.stoppedAt);
  if (result?.terminal !== true || result.businessOutcome !== 'PUBLISHED' || result.analyticsStatus !== 'ready' || !result.executionArn
    || !Number.isFinite(time)) return;
  try {
    const current = JSON.parse(localStorage.getItem(analyticsKey) ?? 'null');
    if (current?.time >= time) return;
    localStorage.setItem(analyticsKey, JSON.stringify({ id: result.executionArn, time }));
  } catch {
    // The existing dashboard refresh remains available.
  }
}

export function pendingAnalyticsRefresh() {
  try {
    const value = localStorage.getItem(analyticsKey);
    return value !== localStorage.getItem(appliedKey) ? value : null;
  } catch {
    return null;
  }
}

export function acknowledgeAnalyticsRefresh(value) {
  if (!value) return;
  try { localStorage.setItem(appliedKey, value); } catch { /* Refresh still completed in this tab. */ }
}

export { analyticsKey };
