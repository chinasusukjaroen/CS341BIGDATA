import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

test('upload API validates metadata and signs a create-only PUT', async t => {
  Object.assign(process.env, {
    AWS_REGION: 'us-east-1',
    AWS_ACCESS_KEY_ID: 'TEST_ACCESS_KEY_ID_ONLY',
    AWS_SECRET_ACCESS_KEY: 'TEST_SECRET_MUST_NOT_LEAK',
    AWS_SESSION_TOKEN: '',
    AWS_PROFILE: '',
    S3_BUCKET_NAME: 'upload-test-only',
    S3_INCOMING_PREFIX: 'incoming/',
    MAX_UPLOAD_SIZE_MB: '10',
    PRESIGNED_URL_EXPIRATION: '300',
    PIPELINE_INGESTION_READY: 'true',
  });
  const { env } = await import('../src/config/env.js');
  const { s3 } = await import('../src/config/aws.js');
  const { app } = await import('../src/app.js');
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    s3.destroy();
  });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const input = { fileName: 'pm25_2025.xlsx', fileSize: 244549, contentType: mime };
  async function upload(body, status = 200, type = 'application/json', attempt) {
    const response = await fetch(base + 'upload-url', {
      method: 'POST', headers: { 'Content-Type': type, ...(attempt ? { 'Idempotency-Key': attempt } : {}) },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status);
    const payload = await response.json();
    assert.doesNotMatch(JSON.stringify(payload), /TEST_SECRET_MUST_NOT_LEAK/);
    if (status !== 200) assert.doesNotMatch(JSON.stringify(payload), /TEST_ACCESS_KEY_ID_ONLY|upload-test-only/);
    return { data: payload.data, response };
  }

  await t.test('health, public settings and request validation', async () => {
    assert.equal((await fetch(base + 'health')).status, 200);
    const settings = await (await fetch(base + 'upload-config')).json();
    assert.equal(settings.data.maxFileSizeBytes, 10485760);
    assert.equal(settings.data.extension, '.xlsx');
    assert.deepEqual(Object.keys(settings.data).sort(), ['acceptedContentTypes', 'extension', 'maxFileSizeBytes']);
    for (const [override, status] of [
      [{ fileName: 'pm25_2025.csv' }, 415], [{ contentType: 'text/plain' }, 415],
      [{ fileSize: 0 }, 400], [{ fileSize: -1 }, 400], [{ fileSize: 1.5 }, 400],
      [{ fileSize: 10485761 }, 413], [{ fileName: '../pm25_2025.xlsx' }, 400],
      [{ fileName: 'folder\\pm25_2025.xlsx' }, 400], [{ objectKey: 'analytics/file.xlsx' }, 400],
      [{ fileName: 'pm25.xlsx' }, 400], [{ fileName: '2024-2025.xlsx' }, 400], [{ year: 1999 }, 400],
    ]) await upload({ ...input, ...override }, status);
    await upload(input, 415, 'text/plain');
  });

  await t.test('concurrent requests coalesce and retries preserve the same key', async () => {
    const original = s3.config.credentials;
    s3.config.credentials = async () => { await delay(60); return original(); };
    try {
      const attempt = randomUUID();
      const retry = () => upload(input, 200, 'application/json', attempt);
      const [first, second] = await Promise.all([retry(), retry()]);
      const { data, response } = first;
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(data, second.data);
      assert.equal(data.batchId, '2025');
      assert.equal(data.objectKey, `incoming/pm25/year=2025/${attempt}__pm25_2025.xlsx`);
      assert.equal(data.method, 'PUT');
      assert.deepEqual(data.headers, { 'Content-Type': mime, 'If-None-Match': '*' });
      assert.match(data.uploadId, /^[0-9a-f-]{36}$/);
      const url = new URL(data.uploadUrl);
      assert.equal(url.protocol, 'https:');
      assert.equal(decodeURIComponent(url.pathname), '/' + data.objectKey);
      assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'content-type;host;if-none-match');
      assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
      assert.equal([...url.searchParams.keys()].some(name => /checksum/i.test(name)), false);
      assert.equal((await retry()).data.objectKey, data.objectKey);
      assert.notEqual((await upload(input)).data.objectKey, data.objectKey);
      const explicit = (await upload({ ...input, fileName: 'Dataset (edited).XLSX', year: 2026, contentType: '' })).data;
      assert.equal(explicit.objectKey, `incoming/pm25/year=2026/${explicit.uploadId}__Dataset (edited).XLSX`);
    } finally {
      s3.config.credentials = original;
    }
  });

  await t.test('invalid AWS configuration and expired credentials are sanitized', async () => {
    const bucket = env.S3_BUCKET_NAME;
    const prefix = env.S3_INCOMING_PREFIX;
    const credentials = s3.config.credentials;
    try {
      env.S3_BUCKET_NAME = undefined;
      await upload(input, 503);
      env.S3_BUCKET_NAME = bucket;
      env.S3_INCOMING_PREFIX = 'analytics/';
      await upload(input, 503);
      env.S3_INCOMING_PREFIX = prefix;
      s3.config.credentials = async () => ({ expiration: new Date(Date.now() - 1000) });
      await upload(input, 503);
      s3.config.credentials = async () => ({
        accessKeyId: 'TEST_ACCESS_KEY_ID_ONLY', secretAccessKey: 'TEST_SECRET_MUST_NOT_LEAK',
        expiration: new Date(Date.now() + 60000),
      });
      const { data } = await upload(input);
      assert.ok(data.expiresIn > 0 && data.expiresIn < 60);
    } finally {
      env.S3_BUCKET_NAME = bucket;
      env.S3_INCOMING_PREFIX = prefix;
      s3.config.credentials = credentials;
    }
  });

  await t.test('rate limiting returns a retry interval', async () => {
    for (let i = 0; i < 32; i++) {
      const response = await fetch(base + 'upload-url', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      if (response.status === 429) {
        assert.ok(Number(response.headers.get('retry-after')) > 0);
        return;
      }
      assert.equal(response.status, 400);
    }
    assert.fail('The server did not rate-limit repeated signing requests.');
  });
});
