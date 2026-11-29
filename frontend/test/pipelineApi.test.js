import assert from 'node:assert/strict';
import test from 'node:test';
import { acknowledgeAnalyticsRefresh, noteAnalyticsReady, pendingAnalyticsRefresh,
  readReferences, rememberReference } from '../src/services/pipelineApi.js';

function prepareStorage(t) {
  const store = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
}

test('both ingestion methods preserve distinct references and keep only the latest 15', t => {
  prepareStorage(t);
  for (let n = 0; n < 16; n++) {
    const id = '12345678-abcd-4f00-9abc-' + String(n).padStart(12, '0');
    const objectKey = 'incoming/pm25/year=2026/' + id + '__air.xlsx';
    rememberReference({ ingestionId: id, objectKey, ingestionMethod: n % 2 ? 'manual' : 'automated',
      year: 2026, fileName: 'air.xlsx', uploadUrl: 'https://unused.invalid', executionStatus: 'RUNNING' });
  }
  const values = readReferences();
  assert.equal(values.length, 15);
  assert.equal(values[0].ingestionMethod, 'manual');
  assert.equal(values[1].ingestionMethod, 'automated');
  assert.equal(values[0].uploadUrl, undefined);
  assert.equal(values[0].executionStatus, undefined);
});

test('only confirmed analytics availability queues one refresh per publication', t => {
  prepareStorage(t);
  const publication = { executionArn: 'execution-one', stoppedAt: '2026-11-28T01:01:00Z', terminal: true };
  noteAnalyticsReady({ ...publication, businessOutcome: 'QUARANTINED' });
  noteAnalyticsReady({ ...publication, businessOutcome: 'DUPLICATE_SKIPPED' });
  noteAnalyticsReady({ ...publication, businessOutcome: 'PUBLISHED', analyticsStatus: 'failed' });
  noteAnalyticsReady({ ...publication, businessOutcome: 'PUBLISHED', analyticsStatus: 'ready', terminal: false });
  assert.equal(pendingAnalyticsRefresh(), null);
  const ready = { ...publication, businessOutcome: 'PUBLISHED', analyticsStatus: 'ready' };
  noteAnalyticsReady(ready);
  const signal = pendingAnalyticsRefresh();
  assert.equal(JSON.parse(signal).id, 'execution-one');
  acknowledgeAnalyticsRefresh(signal);
  noteAnalyticsReady(ready);
  assert.equal(pendingAnalyticsRefresh(), null);
  noteAnalyticsReady({ ...ready, executionArn: 'execution-two', stoppedAt: '2026-11-28T01:02:00Z' });
  assert.equal(JSON.parse(pendingAnalyticsRefresh()).id, 'execution-two');
});
