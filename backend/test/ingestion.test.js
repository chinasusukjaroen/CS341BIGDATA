import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { test } from 'node:test';

test('ingestion submits raw attempts without querying published datasets', async t => {
  Object.assign(process.env, {
    AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'LOCAL_ONLY_ACCESS_KEY',
    AWS_SECRET_ACCESS_KEY: 'LOCAL_ONLY_TEST_SECRET', AWS_SESSION_TOKEN: '', AWS_PROFILE: '',
    S3_BUCKET_NAME: 'ingestion-test-only', S3_INCOMING_PREFIX: 'incoming/',
    DATASET_DOWNLOAD_TIMEOUT_MS: '1000', MAX_DATASET_DOWNLOAD_SIZE_MB: '5',
    PIPELINE_INGESTION_READY: 'false',
  });
  const { env } = await import('../src/config/env.js');
  const { app } = await import('../src/app.js');
  const { s3 } = await import('../src/config/aws.js');
  const { getDatasetSource } = await import('../src/config/datasetSources.js');
  const { checkWorkbook, downloadDataset, readBounded } = await import('../src/services/datasetDownload.service.js');
  const { importDataset } = await import('../src/services/ingestion.service.js');
  const workbook = await readFile(new URL('../../pm25_weather/test/2024_WithEdit.xlsx', import.meta.url));
  const hash = createHash('sha256').update(workbook).digest('hex');
  const objects = new Map();
  const heads = [];
  let lostResponse = false;
  const unconfirmed = Object.assign(new Error('private test error'), { code: 'ECONNRESET' });
  const original = s3.send;
  s3.send = async command => {
    const request = command.input;
    if (command.constructor.name === 'HeadObjectCommand') {
      heads.push(request.Key);
      assert.ok(objects.has(request.Key), 'HEAD checks the exact submitted attempt');
      const previous = objects.get(request.Key);
      return { Metadata: previous.Metadata, ChecksumSHA256: previous.ChecksumSHA256 };
    }
    assert.equal(command.constructor.name, 'PutObjectCommand');
    assert.match(request.Key, /^incoming\/pm25\/year=20\d{2}\/[0-9a-f-]{36}__20\d{2}\.xlsx$/);
    assert.equal(request.IfNoneMatch, '*');
    if (objects.has(request.Key)) throw Object.assign(new Error(), { $metadata: { httpStatusCode: 412 } });
    objects.set(request.Key, request);
    if (lostResponse) throw unconfirmed;
    return { $metadata: { httpStatusCode: 200 } };
  };
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    s3.send = original;
    s3.destroy();
  });
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}/api`;
  const post = (route, body, attempt) => fetch(origin + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(attempt ? { 'Idempotency-Key': attempt } : {}) },
    body: JSON.stringify(body),
  });
  const fixtureDownload = async () => workbook;

  await t.test('catalog supports all six years with safe deployment gating', async () => {
    const response = await fetch(origin + '/import/sources');
    const { data } = await response.json();
    assert.deepEqual(data.map(source => source.year), [2026, 2025, 2024, 2023, 2022, 2021]);
    assert.ok(data.every(source => source.sourceUrl === `https://air4thai.net/daily_download/PM2.5/${source.year}.xlsx`));
    for (const body of [{ year: 2020 }, { year: 2027 }, { year: '2024' }, { year: 2024.1 }, { year: 2024, sourceUrl: 'http://localhost/' }]) {
      assert.equal((await post('/import', body)).status, 400);
    }
    assert.equal((await post('/import', { year: 2026 }, 'bad-attempt')).status, 400);
    const blocked = await post('/import', { year: 2026 }, randomUUID());
    assert.equal(blocked.status, 503);
    assert.equal((await blocked.json()).code, 'PIPELINE_NOT_READY');
    assert.equal((await fetch(origin + '/health')).status, 200);
    assert.equal(objects.size, 0);
    env.pipelineIngestionReady = true;
  });

  await t.test('rejects broken and oversized files, HTML, redirects and timed-out downloads', async () => {
    assert.equal(checkWorkbook(workbook).hasDataSheet, true);
    assert.throws(() => checkWorkbook(Buffer.from('PK\u0003\u0004not a workbook')), { statusCode: 422 });
    assert.throws(() => checkWorkbook(Buffer.alloc(0)), { statusCode: 422 });
    const source = getDatasetSource(2024);
    await assert.rejects(readBounded(Readable.from([Buffer.alloc(4), Buffer.alloc(4)]), 5), { statusCode: 413 });
    await assert.rejects(downloadDataset(source, async () => ({
      status: 200, headers: { 'content-type': 'text/html' }, data: Readable.from([Buffer.from('<html>')]),
    })), { statusCode: 422 });
    await assert.rejects(downloadDataset(source, async (url, options) => {
      assert.equal(url, source.sourceUrl);
      assert.equal(options.maxRedirects, 0);
      return { status: 302, headers: { location: 'http://127.0.0.1:8080/' }, data: Readable.from([]) };
    }), { statusCode: 502 });
    const keepAlive = setTimeout(() => {}, 2000);
    try {
      await assert.rejects(downloadDataset(source, async (url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })), { statusCode: 504 });
    } finally {
      clearTimeout(keepAlive);
    }
    await assert.rejects(importDataset({ year: 2024 }, async () => Buffer.from('not xlsx')), { statusCode: 422 });
    assert.equal(objects.size, 0);
  });

  await t.test('identical bytes and changed same-year workbooks each reach S3 on a new attempt', async () => {
    const first = await importDataset({ year: 2024 }, fixtureDownload);
    assert.equal(first.objectKey, `incoming/pm25/year=2024/${first.ingestionId}__2024.xlsx`);
    assert.equal(first.sha256, hash);
    assert.equal(first.ingestionStatus, 'stored');
    assert.equal(first.pipelineStatus, 'awaiting_execution');
    const object = objects.get(first.objectKey);
    assert.deepEqual(object.Body, workbook);
    assert.equal(object.Metadata['original-filename'], '2024.xlsx');
    assert.equal(object.Metadata['source-url'], getDatasetSource(2024).sourceUrl);
    const next = await importDataset({ year: 2024 }, fixtureDownload);
    assert.notEqual(next.objectKey, first.objectKey);
    assert.equal(next.sha256, first.sha256);
    const revised = await readFile(new URL('../../pm25_weather/test/2024_No_Bangkok.xlsx', import.meta.url));
    assert.notEqual((await importDataset({ year: 2024 }, async () => revised)).sha256, first.sha256);
    assert.equal(objects.size, 3);
    assert.deepEqual(heads, []);
  });

  await t.test('manual signing accepts identical bytes and preserves the attempt key on retry', async () => {
    const file = { fileName: '2024.xlsx', fileSize: workbook.length, year: 2024, sha256: hash };
    const id = randomUUID();
    const response = await post('/upload-url', file, id);
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.equal(data.objectKey, `incoming/pm25/year=2024/${id}__2024.xlsx`);
    const signed = new URL(data.uploadUrl).searchParams.get('X-Amz-SignedHeaders').split(';');
    assert.ok(Object.keys(data.headers).every(header => signed.includes(header.toLowerCase())));
    assert.equal(data.headers['x-amz-checksum-sha256'], Buffer.from(hash, 'hex').toString('base64'));
    assert.equal((await (await post('/upload-url', file, id)).json()).data.objectKey, data.objectKey);
    assert.notEqual((await (await post('/upload-url', file, randomUUID())).json()).data.objectKey, data.objectKey);
    assert.deepEqual(heads, []);
  });

  await t.test('a lost PUT response verifies only the same request key', async () => {
    const attempt = randomUUID();
    let release;
    const first = importDataset({ year: 2026 }, () => new Promise(resolve => { release = resolve; }), attempt);
    await assert.rejects(importDataset({ year: 2026 }, fixtureDownload, attempt), { statusCode: 409 });
    lostResponse = true;
    release(workbook);
    const recovered = await first;
    lostResponse = false;
    assert.equal(recovered.ingestionStatus, 'stored');
    assert.equal(recovered.pipelineStatus, 'awaiting_execution');
    const retry = await importDataset({ year: 2026 }, fixtureDownload, attempt);
    assert.equal(retry.objectKey, recovered.objectKey);
    assert.deepEqual(heads, [recovered.objectKey, recovered.objectKey]);
    assert.equal(objects.size, 4);
  });
});
