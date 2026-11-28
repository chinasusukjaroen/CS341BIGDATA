import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fixture, fixtureBody, fixtureVariables } from './fixtures/analytics.js';

test('analytics routes read the publisher contract via the shared S3 client', async t => {
  process.env.AWS_REGION = 'us-east-1';
  process.env.S3_BUCKET_NAME = 'analytics-test-only';
  process.env.S3_ANALYSIS_PREFIX = 'test-analytics/';
  process.env.ANALYTICS_CACHE_TTL_SECONDS = '1';
  const { s3 } = await import('../src/config/aws.js');
  const { app } = await import('../src/app.js');
  const failures = new Map();
  const calls = [];
  let objects = fixture();
  const manifest = 'test-analytics/_SUCCESS.json';
  const kpi = 'test-analytics/overall/kpi.json';
  const original = s3.send;
  s3.send = async command => {
    assert.equal(command.constructor.name, 'GetObjectCommand');
    assert.equal(command.input.Bucket, 'analytics-test-only');
    const key = command.input.Key;
    calls.push(key);
    const name = failures.get(key) ?? (!objects.has(key) && 'NoSuchKey');
    if (name) throw Object.assign(new Error('PRIVATE_TEST_DETAILS'), { name });
    return fixtureBody(objects.get(key));
  };
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    s3.send = original;
    s3.destroy();
  });
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}/api/`;
  async function read(route, status = 200, analytics = true) {
    const response = await fetch(origin + (analytics ? 'analytics/' : '') + route);
    assert.equal(response.status, status, route);
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /PRIVATE_TEST_DETAILS|analytics-test-only/);
    return body;
  }

  await t.test('health, query validation, and concurrent requests', async () => {
    assert.equal((await read('health', 200, false)).status, 'success');
    await read('monthly?year=2024&year=2025', 400);
    await read('stations?year=../../', 400);
    await read('scatter?variable=weather_code', 400);
    await read('summary?bucket=other', 400);
    assert.equal(calls.length, 0);
    const [summary, second, yearly, monthly, station, weather, correlation, scatter, metadata] = await Promise.all([
      read('summary'), read('summary'), read('yearly'), read('monthly?year=2024'), read('stations?year=2024'),
      read('weather'), read('correlation'), read('scatter'), read('metadata'),
    ]);
    assert.deepEqual(summary, second);
    assert.equal(summary.data.metrics.avgPm25, 22);
    assert.equal(summary.data.metrics.avgHumidity, null);
    assert.equal(summary.metadata.generatedAt, '2026-01-05T08:00:00+00:00');
    assert.deepEqual(yearly.data.items.map(row => row.year), [2024, 2025]);
    assert.deepEqual(monthly.data.items.map(row => row.pm25), [20, null]);
    assert.deepEqual(station.data.items.map(row => row.stationId), ['A', 'B']);
    assert.equal(station.data.items[0].lat, 13.75);
    assert.equal(station.data.items[0].lon, 100.5);
    assert.equal(station.data.items[0].avgTemperature, 28);
    assert.equal(station.data.items[0].avgHumidity, 71);
    assert.equal(station.data.items[1].lat, undefined);
    const noCoordinates = await read('stations?year=2025');
    assert.equal(noCoordinates.data.items[0].lon, undefined);
    const allStations = await read('stations?year=all');
    assert.equal(allStations.data.year, 'all');
    assert.deepEqual(allStations.data.items.map(row => row.year), [2024, 2024, 2025]);
    assert.deepEqual(weather.data.variables.map(row => row.id), fixtureVariables);
    assert.equal(correlation.data.items[1].correlation, null);
    assert.equal(correlation.data.items[2].correlation, -1);
    assert.equal(scatter.data.totalPairCount, 3);
    assert.deepEqual(scatter.data.trendLine, [{ x: 24, y: 10 }, { x: 26, y: 30 }]);
    assert.deepEqual(metadata.data.stations, ['A', 'B']);
    assert.deepEqual(metadata.data.years, [2024, 2025, 2026]);
    assert.deepEqual(metadata.data.dataYears, [2024, 2025]);
    assert.deepEqual(metadata.data.stationYears, [2024, 2025]);
    assert.equal(metadata.data.stationsComplete, true);
    assert.equal(calls.filter(key => key === manifest).length, 1);
    assert.equal(calls.filter(key => key === kpi).length, 1);
    assert.equal(calls.filter(key => key.endsWith('correlation.json')).length, 1);
    assert.equal((await read('monthly')).data.year, 2025);
    assert.equal((await read('stations')).data.year, 2025);
    assert.deepEqual((await read('monthly?year=2026')).data.items.map(row => row.pm25), [null, null]);
    assert.deepEqual((await read('scatter?variable=relative_humidity_2m_mean')).data.items, []);
    await read('monthly?year=2023', 404);
  });

  await t.test('refresh reads a newer publication, cooldown limits requests, TTL expires', async () => {
    objects = fixture('2026-02-07T08:00:00+00:00', 27);
    assert.equal((await read('summary')).data.metrics.avgPm25, 22);
    await Promise.all([read('metadata?refresh=1'), read('metadata?refresh=1')]);
    assert.equal((await read('summary')).data.metrics.avgPm25, 27);
    assert.equal(calls.filter(key => key === manifest).length, 2);
    await read('metadata?refresh=1');
    assert.equal(calls.filter(key => key === manifest).length, 2);
    await delay(1100);
    await read('summary');
    assert.equal(calls.filter(key => key === manifest).length, 3);
  });

  await t.test('sanitized S3 failures remain retryable and health stays up', async () => {
    const newest = fixture('2026-03-07T08:00:00+00:00');
    objects = newest;
    await delay(1100);
    for (const [error, status] of [['NoSuchKey', 404], ['ExpiredToken', 503], ['AccessDenied', 502], ['TimeoutError', 504]]) {
      failures.set(kpi, error);
      await read('summary', status);
    }
    failures.clear();
    const originalKpi = newest.get(kpi);
    objects.set(kpi, '{bad json');
    await read('summary', 502);
    objects.set(kpi, { ...originalKpi, metadata: { ...originalKpi.metadata, generated_at: '2026-04-07T08:00:00+00:00' } });
    await read('summary', 409);
    objects.set(kpi, originalKpi);
    await read('summary');
    await read('health', 200, false);
  });
});
