import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { env } from '../src/config/env.js';
import { awsError, makePipelineService } from '../src/services/pipeline.service.js';
import { stages, summarizeExecution } from '../src/services/pipelineHistory.js';

const t0 = Date.parse('2026-01-01T00:00:00Z');
const manifest = 'analytics/_SUCCESS.json';
const meta = { analyticsManifestKey: manifest };
const workflow = 'arn:aws:states:ap-southeast-1:123456789012:stateMachine:pm25';
const arn = name => workflow.replace(':stateMachine:', ':execution:') + ':' + name;
const id = '12345678-abcd-4f00-9abc-123456789012';
const key = 'incoming/pm25/year=2025/' + id + '__air.xlsx';
const input = { detail: { bucket: { name: 'test-bucket' }, object: { key, etag: 'abc', 'version-id': '1' } } };

function timeline() {
  const events = [];
  function add(type, key, details) {
    const id = events.length + 1;
    events.push({ id, previousEventId: id - 1, timestamp: new Date(t0 + id * 1000), type, ...(key && { [key]: details }) });
  }
  function enter(name, input = {}, type = 'Task') {
    add(type + 'StateEntered', 'stateEnteredEventDetails', { name, input: JSON.stringify(input) });
  }
  function exit(name, output = {}, type = 'Task') {
    add(type + 'StateExited', 'stateExitedEventDetails', { name, output: JSON.stringify(output) });
  }
  function task(name, output, input, resourceType) {
    enter(name, input);
    add('TaskScheduled', 'taskScheduledEventDetails', { resourceType });
    add('TaskStarted');
    add('TaskSucceeded');
    exit(name, output);
  }
  function failure() {
    add('TaskFailed', 'taskFailedEventDetails', { error: 'Lambda.ServiceException', cause: 'private credentials' });
  }
  function result(status = 'RUNNING', output = {}) {
    return summarizeExecution({ status, output: JSON.stringify(output), startDate: events[0].timestamp,
      stopDate: status === 'RUNNING' ? undefined : events.at(-1).timestamp },
    events, true, meta, t0 + 200000);
  }
  add('ExecutionStarted');
  return { events, add, enter, exit, task, failure, result };
}

function rejection(output) {
  const trace = timeline();
  const inp = { validation: { status: 'NOT_PASSED', errors: ['MISSING_DATA_SHEET', 'private detail'] } };
  trace.task('Check_batch');
  trace.task('Validate_batch', inp);
  if (output === null) {
    trace.enter('Quarantine_batch', inp);
    trace.failure();
    trace.add('ExecutionFailed');
  } else {
    trace.task('Quarantine_batch', output, inp);
    trace.enter('Quarantined', {}, 'Succeed');
    trace.add('ExecutionSucceeded');
  }
  return trace;
}

test('completed stages, real timestamps and analytics manifest drive progress and completion', () => {
  const trace = timeline();
  for (const [id] of stages.slice(0, -1)) trace.task(id);
  trace.task('Analysis_batch', { status: 'SUCCESS', manifest_key: manifest });
  trace.enter('Published', {}, 'Succeed');
  trace.add('ExecutionSucceeded');
  const summary = trace.result('SUCCEEDED');
  assert.equal(summary.businessOutcome, 'PUBLISHED');
  assert.equal(summary.displayStatus, 'completed');
  assert.equal(summary.analyticsManifestKey, manifest);
  assert.deepEqual(summary.progress, { completedStages: 9, totalStages: 9 });
  assert.equal(summary.durationMs, (trace.events.length - 1) * 1000);
  assert.equal(summary.stages[0].durationMs, 4000);
});

test('wait and retry are conditional and do not inflate main stage completion', () => {
  const trace = timeline();
  trace.task('Check_batch', { check: { status: 'WAIT_FOR_YEAR' } });
  trace.enter('WaitForYear', {}, 'Wait');
  const waiting = trace.result();
  assert.equal(waiting.displayStatus, 'waiting_for_year');
  assert.equal(waiting.currentStage, 'WaitForYear');
  assert.equal(waiting.progress.completedStages, 0);
  trace.exit('WaitForYear', {}, 'Wait');
  trace.enter('Check_batch');
  trace.add('TaskScheduled');
  trace.failure();
  trace.add('TaskScheduled');
  const retried = trace.result();
  assert.equal(retried.stages.find(stage => stage.id === 'WaitForYear').status, 'completed');
  assert.equal(retried.stages[0].status, 'retrying');
  assert.equal(retried.stages[0].attemptCount, 3);
});

test('duplicate skips and unfamiliar success cannot claim publication', () => {
  const trace = timeline();
  trace.task('Check_batch', { check: { status: 'ALREADY_PROCESSED', outcome: 'DUPLICATE_SKIPPED' } });
  trace.enter('StopAtAlreadyProcessed', {}, 'Succeed');
  trace.add('ExecutionSucceeded');
  const summary = trace.result('SUCCEEDED');
  assert.equal(summary.displayStatus, 'duplicate_skipped');
  assert.equal(summary.stages[1].status, 'skipped');
  assert.equal(summary.progress.completedStages, 1);
  assert.equal(summary.analyticsStatus, null);
  assert.equal(trace.result('SUCCEEDED', { check: { outcome: 'EVENT_ALREADY_HANDLED' } }).businessOutcome,
    'DUPLICATE_SKIPPED');
  const replay = timeline();
  replay.task('Check_batch', { check: { outcome: 'EVENT_ALREADY_HANDLED' } });
  replay.enter('StopAtAlreadyProcessed', {}, 'Succeed');
  replay.add('ExecutionSucceeded');
  assert.equal(replay.result('SUCCEEDED').businessOutcome, 'EVENT_ALREADY_HANDLED');
  assert.equal(timeline().result('SUCCEEDED').businessOutcome, null);
});

test('failure, abort and timeout reflect the execution and identify the last stage', () => {
  for (const [status, terminal] of [['FAILED', 'Failed'], ['ABORTED', 'Aborted'], ['TIMED_OUT', 'TimedOut']]) {
    const trace = timeline();
    trace.enter('Fetch_weather');
    trace.add('TaskScheduled');
    trace.add('Execution' + terminal);
    const summary = trace.result(status);
    assert.equal(summary.displayStatus, status.toLowerCase());
    assert.equal(summary.error.stage, 'Fetch_weather');
    assert.equal(summary.stages.find(stage => stage.id === 'Analysis_batch').status, 'not_executed');
  }
});

test('Iceberg publication and downstream analytics failure remain separate', () => {
  const trace = timeline();
  trace.task('PublishIceberg');
  assert.equal(trace.result().publicationStatus, 'committed');
  trace.task('FinalizeIceberg');
  trace.enter('Analysis_batch');
  trace.failure();
  trace.add('ExecutionFailed');
  const summary = trace.result('FAILED');
  assert.equal(summary.publicationStatus, 'published');
  assert.equal(summary.displayStatus, 'published_analytics_failed');
  assert.equal(summary.analyticsStatus, 'failed');
  assert.equal(summary.analyticsManifestKey, null);
  assert.equal(summary.error.type, 'Lambda.ServiceException');
  assert.equal(summary.error.reason, null);
});

test('Lambda publisher success needs commit evidence and verified finalization', () => {
  const withoutCommit = timeline();
  withoutCommit.task('PublishIceberg', { publish_result: { status: 'OK' } }, {}, 'lambda');
  assert.equal(withoutCommit.result().publicationStatus, null);
  assert.equal(withoutCommit.result().stages.find(stage => stage.id === 'PublishIceberg').status, 'unknown');
  withoutCommit.task('FinalizeIceberg', { verify: { publish_status: 'PUBLISHED' } });
  assert.equal(withoutCommit.result().businessOutcome, null);

  const withCommit = timeline();
  withCommit.task('PublishIceberg', { publish_result: { publisher: 'lambda-pyiceberg', status: 'COMMITTED',
    snapshot_id: '987654321012345678', receipt_key: 'iceberg-publish-receipts/year=2025/run_id=fixture.json', recovered: true } }, {}, 'lambda');
  assert.equal(withCommit.result().publicationStatus, 'committed');
  assert.equal(withCommit.result().stages.find(stage => stage.id === 'PublishIceberg').component, 'AWS Lambda + PyIceberg');
  assert.equal(withCommit.result().publicationRecovered, true);
  withCommit.task('FinalizeIceberg', { verify: { publish_status: 'PUBLISHED' } });
  assert.equal(withCommit.result().publicationStatus, 'published');
  const legacy = timeline();
  legacy.task('PublishIceberg', {}, {}, 'glue');
  assert.equal(legacy.result().publicationStatus, 'committed');
  assert.equal(legacy.result().stages.find(stage => stage.id === 'PublishIceberg').component, 'Glue');
});

test('quarantine requires branch and task evidence and exposes only supported metadata', () => {
  const confirmed = rejection({ quarantine: { reason: 'MISSING_DATA_SHEET', quarantine_key: 'quarantine/batch.xlsx' } })
    .result('SUCCEEDED');
  assert.equal(confirmed.executionStatus, 'SUCCEEDED');
  assert.equal(confirmed.businessOutcome, 'QUARANTINED');
  assert.equal(confirmed.quarantine.failedStage, 'Validate_batch');
  assert.equal(confirmed.quarantine.objectKey, 'quarantine/batch.xlsx');
  assert.equal(confirmed.quarantine.reason, 'MISSING_DATA_SHEET');
  assert.deepEqual(confirmed.quarantine.errors, ['MISSING_DATA_SHEET']);
  assert.equal(confirmed.stages.find(stage => stage.id === 'Fetch_weather').status, 'not_executed');
  assert.equal(confirmed.publicationStatus, 'not_published');
  assert.equal(confirmed.analyticsManifestKey, null);
  const withoutExtras = rejection({}).result('SUCCEEDED');
  assert.equal(withoutExtras.quarantine.objectKey, null);
  assert.equal(withoutExtras.quarantine.reason, null);
  assert.equal(rejection(null).result('FAILED').quarantine, null);
  assert.equal(rejection({ quarantine: { status: 'FAILED' } }).result('SUCCEEDED').quarantine, null);
});

test('weather validation fails without entering a quarantine branch', () => {
  const trace = timeline();
  trace.task('Validate_weather', { weather_validation: { status: 'FAILED', error_counts: { EMPTY_WEATHER: 1 } } });
  trace.enter('WeatherFetchFailed', {}, 'Fail');
  trace.add('ExecutionFailed');
  const summary = trace.result('FAILED');
  assert.equal(summary.businessOutcome, 'VALIDATION_FAILED');
  assert.equal(summary.quarantine, null);
  assert.equal(summary.error.reason, 'EMPTY_WEATHER');
});

test('incomplete history cannot report a current stage or skipped work', () => {
  const trace = timeline();
  trace.enter('WaitForYear', {}, 'Wait');
  const summary = summarizeExecution({ status: 'RUNNING' }, trace.events, false, {}, t0);
  assert.equal(summary.historyPartial, true);
  assert.equal(summary.currentStage, null);
  assert.equal(summary.waitingSince, null);
  assert.equal(summary.stages[0].status, 'unknown');
});

function mockService({ inputs = { exact: input }, recorded, quarantine = false, age = 10_000, listToken, listPage } = {}) {
  Object.assign(env, { STATE_MACHINE_ARN: workflow, AWS_REGION: 'ap-southeast-1',
    S3_BUCKET_NAME: 'test-bucket', S3_ANALYSIS_PREFIX: 'analytics/' });
  const events = quarantine ? rejection({}).events : timeline().events;
  const calls = [];
  const sfn = { async send(cmd) {
    const name = cmd.constructor.name;
    calls.push([name, cmd.input]);
    if (name === 'DescribeStateMachineCommand') return { type: 'STANDARD' };
    if (name === 'ListExecutionsCommand') {
      if (listPage) return listPage();
      return { executions: Object.keys(inputs).map(name => ({ name, executionArn: arn(name), startDate: new Date(t0) })), nextToken: listToken };
    }
    if (name === 'DescribeExecutionCommand') {
      const name = cmd.input.executionArn.split(':').at(-1);
      return { executionArn: arn(name), stateMachineArn: workflow, status: quarantine ? 'SUCCEEDED' : 'RUNNING',
        input: JSON.stringify(inputs[name]), startDate: new Date(t0), ...(quarantine && { stopDate: new Date(t0 + 30000) }) };
    }
    return cmd.input.nextToken ? { events: events.slice(1) } : { events: events.slice(0, 1), nextToken: 'more' };
  } };
  const mappingKey = 'pipeline-results/year=2025/' + createHash('sha256').update(key + '\0abc').digest('hex') + '.json';
  const storage = { async send(cmd) {
    calls.push([cmd.constructor.name, cmd.input]);
    if (cmd.constructor.name === 'HeadObjectCommand') return { LastModified: new Date(t0 - age), ETag: '"abc"', VersionId: '1', Metadata: { 'ingestion-method': 'manual' } };
    assert.equal(cmd.input.Key, mappingKey);
    if (!recorded) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
    const json = JSON.stringify({ execution: arn(recorded), source_key: key, source_etag: 'abc', batch_id: '2025' });
    return { ContentLength: Buffer.byteLength(json), Body: { async transformToString() { return json; }, destroy() {} } };
  } };
  return { calls, service: makePipelineService({ sfn, storage, now: () => t0 }) };
}

test('attempt lookup checks the exact source key, skips wrong versions and consumes history pages', async () => {
  const wrongKey = { bucket: 'test-bucket', source_key: key.replace('air.xlsx', 'other.xlsx') };
  const wrongVersion = { bucket: 'test-bucket', source_key: key, source_etag: 'abc', source_version_id: '2' };
  const { service, calls } = mockService({ inputs: { wrongKey, wrongVersion, exact: input } });
  await assert.rejects(service.getStatus(id, key.replace(id, id.replace(/^1/, '2'))), error => error.statusCode === 400);
  const status = await service.getStatus(id, key);
  assert.equal(status.executionId, 'exact');
  assert.equal(status.mapping, 'execution_input');
  assert.equal(status.ingestionMethod, 'manual');
  assert.equal(calls.filter(([name]) => name === 'GetExecutionHistoryCommand').length, 2);
  await service.getStatus(id, key);
  assert.equal(calls.filter(([name]) => name === 'ListExecutionsCommand').length, 1);
});

test('a validated event receipt can disambiguate multiple identical inputs', async () => {
  const { service, calls } = mockService({ inputs: { exact: input, duplicate: input }, recorded: 'exact' });
  const result = await service.getStatus(id, key);
  assert.equal(result.mapping, 'event_result');
  assert.equal(result.executionArn, arn('exact'));
  assert.ok(calls.every(([name]) => name !== 'ListExecutionsCommand'));
});

test('ambiguous and missing candidates remain distinct from an execution result', async () => {
  const { service } = mockService({ inputs: { exact: input, duplicate: input }, age: 150_000 });
  const ambiguous = await service.getStatus(id, key);
  assert.equal(ambiguous.displayStatus, 'execution_not_resolved');
  assert.equal(ambiguous.mapping, 'multiple_exact_matches');
  assert.equal(ambiguous.executionArn, null);
  const waiting = await mockService({ inputs: {} }).service.getStatus(id, key);
  assert.equal(waiting.displayStatus, 'awaiting_execution');
  assert.equal(waiting.executionStatus, null);
  const bounded = await mockService({ listToken: 'unscanned' }).service.getStatus(id, key);
  assert.equal(bounded.mapping, 'bounded_search');
  assert.equal(bounded.executionArn, null);
});

test('history filter exposes quarantined rows from their actual branch and allows pagination', async () => {
  const { service, calls } = mockService({ quarantine: true, listToken: 'next' });
  const result = await service.list({ limit: '2', status: 'QUARANTINED', year: '2025', ingestionMethod: 'manual' });
  assert.deepEqual(result.items.map(item => [item.executionId, item.businessOutcome]), [['exact', 'QUARANTINED']]);
  assert.equal(result.nextToken, 'next');
  assert.equal(calls.find(([name]) => name === 'ListExecutionsCommand')[1].statusFilter, 'SUCCEEDED');
  await service.list({ limit: '2', status: 'QUARANTINED', nextToken: result.nextToken });
  assert.equal(calls.findLast(([name]) => name === 'ListExecutionsCommand')[1].nextToken, 'next');
  assert.equal((await service.getDetails('exact')).quarantine.errors[0], 'MISSING_DATA_SHEET');
  await assert.rejects(service.getDetails(arn('exact')), error => error.statusCode === 400);
});

test('history refresh fetches a fresh AWS page while preserving filters and pagination', async () => {
  const { service, calls } = mockService({ quarantine: true });
  const filters = { limit: '2', status: 'QUARANTINED', year: '2025', ingestionMethod: 'manual', nextToken: 'page-2' };
  await service.list(filters);
  await service.list(filters);
  const fresh = await service.list({ ...filters, refresh: '1' });
  assert.deepEqual(fresh.items.map(item => item.businessOutcome), ['QUARANTINED']);
  const requests = calls.filter(([name]) => name === 'ListExecutionsCommand');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0][1], requests[1][1]);
  await assert.rejects(service.list({ refresh: 'false' }), error => error.statusCode === 400);
});

test('a terminal execution drops from Running history even if AWS briefly lists it', async () => {
  const { service } = mockService({ quarantine: true });
  const history = await service.list({ status: 'RUNNING', refresh: '1' });
  assert.deepEqual(history.items, []);
});

test('a slower pre-completion history request cannot replace the refreshed page', async () => {
  const started = Promise.withResolvers();
  const slow = Promise.withResolvers();
  let requests = 0;
  const { service } = mockService({ listPage() {
    if (++requests === 1) {
      started.resolve();
      return slow.promise;
    }
    return { executions: [], nextToken: 'fresh' };
  } });
  const older = service.list();
  await started.promise;
  const refreshed = await Promise.all([service.list({ refresh: '1' }), service.list({ refresh: '1' })]);
  assert.deepEqual(refreshed.map(page => page.nextToken), ['fresh', 'fresh']);
  slow.resolve({ executions: [], nextToken: 'old' });
  assert.equal((await older).nextToken, 'old');
  assert.equal((await service.list()).nextToken, 'fresh');
  assert.equal(requests, 2);
});

test('monitoring configuration and AWS errors are sanitized', async () => {
  const { service } = mockService();
  env.STATE_MACHINE_ARN = undefined;
  await assert.rejects(service.list(), error => error.statusCode === 503);
  const mapped = awsError(Object.assign(new Error('private ARN/credentials'), { name: 'AccessDeniedException' }));
  assert.equal(mapped.statusCode, 503);
  assert.doesNotMatch(mapped.message, /private/);
  assert.equal(awsError({ name: 'ThrottlingException' }).statusCode, 429);
  assert.equal(awsError({ name: 'ExecutionDoesNotExist' }).statusCode, 404);
});

