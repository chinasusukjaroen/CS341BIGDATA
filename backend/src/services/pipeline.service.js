import { createHash } from 'node:crypto';
import { DescribeExecutionCommand, DescribeStateMachineCommand, GetExecutionHistoryCommand, ListExecutionsCommand } from '@aws-sdk/client-sfn';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';
import { s3, stepFunctions } from '../config/aws.js';
import { ApiError } from '../middlewares/errorHandler.js';
import { iso, parseData, summarizeExecution } from './pipelineHistory.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const executionName = /^[a-z0-9_+=.@-]{1,80}$/i;
const incoming = /^incoming\/pm25\/year=(20\d{2})\/([\p{L}\p{M}\p{N} ._()\-]+\.(?:xlsx|csv))$/iu;
const statuses = new Set(['RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT', 'ABORTED', 'PENDING_REDRIVE', 'QUARANTINED']);
const gone = error => ['ExecutionDoesNotExist', 'NoSuchKey', 'NotFound'].includes(error.name)
  || error.$metadata?.httpStatusCode === 404;
const stripETag = value => typeof value === 'string' ? value.replace(/^"|"$/g, '') : null;

function awsError(error) {
  if (error instanceof ApiError) return error;
  if (gone(error)) return new ApiError(404, 'The execution or object was not found.');
  if (error.name === 'InvalidToken') return new ApiError(400, 'The history page token expired or is invalid. Refresh the list.');
  if (['AccessDenied', 'AccessDeniedException', 'UnauthorizedOperation', 'CredentialsProviderError', 'ExpiredToken',
    'ExpiredTokenException', 'UnrecognizedClientException', 'InvalidClientTokenId'].includes(error.name)
    || error.$metadata?.httpStatusCode === 403) {
    return new ApiError(503, 'AWS permissions or credentials prevented reading pipeline status.', { code: 'MONITORING_ACCESS' });
  }
  if (/throttl|tooMany|limitExceeded/i.test(error.name)) {
    return new ApiError(429, 'AWS is limiting monitoring requests. Try again shortly.', { code: 'MONITORING_THROTTLED' });
  }
  if (/abort|timeout/i.test(error.name)) return new ApiError(504, 'The monitoring request to AWS timed out.');
  return new ApiError(502, 'Unable to retrieve pipeline status. The pipeline may still be running.');
}

function machine() {
  const arn = env.STATE_MACHINE_ARN;
  if (!arn || !/^(arn:[\w-]+:states:[\w-]+:\d{12}):stateMachine:[A-Za-z0-9_.-]{1,80}$/.test(arn) || !env.AWS_REGION) {
    throw new ApiError(503, 'Configure the unqualified Standard STATE_MACHINE_ARN and AWS_REGION for monitoring.',
      { code: 'MONITORING_CONFIGURATION' });
  }
  return { arn, prefix: arn.replace(':stateMachine:', ':execution:') + ':' };
}

function validArn(arn, cfg) {
  return typeof arn === 'string' && arn.startsWith(cfg.prefix) && executionName.test(arn.slice(cfg.prefix.length));
}

export function makePipelineService({ sfn = stepFunctions, storage = s3, now = Date.now } = {}) {
  const send = command => sfn.send(command, { abortSignal: AbortSignal.timeout(6500) });
  const sendS3 = command => storage.send(command, { abortSignal: AbortSignal.timeout(6500) });
  const cache = new Map();
  const pending = new Map();
  const historySnapshots = new Map();

  async function cached(key, ttl, read, refresh = false) {
    const active = pending.get(key);
    if (active && (!refresh || active.refresh)) return active.promise;
    const value = cache.get(key);
    if (!refresh && value && value.expires > now()) return value.data;
    const promise = Promise.resolve().then(read).then(data => {
      if (pending.get(key)?.promise === promise) {
        if (cache.size >= 250) cache.delete(cache.keys().next().value);
        cache.set(key, { data, expires: now() + (typeof ttl === 'function' ? ttl(data) : ttl) });
      }
      return data;
    }).finally(() => {
      if (pending.get(key)?.promise === promise) pending.delete(key);
    });
    pending.set(key, { promise, refresh });
    return promise;
  }
  async function standard(cfg) {
    await cached([cfg.arn, 'standard'].join('|'), 600000, async () => {
      const info = await send(new DescribeStateMachineCommand({ stateMachineArn: cfg.arn, includedData: 'METADATA_ONLY' }));
      if (info.type !== 'STANDARD') throw new ApiError(503, 'Pipeline history requires a Standard Step Functions workflow.',
        { code: 'MONITORING_WORKFLOW_TYPE' });
      return true;
    });
  }

  async function describe(arn, cfg) {
    if (!validArn(arn, cfg)) throw new ApiError(404, 'Execution was not found on the configured state machine.');
    return cached(arn + '|describe', 1800, async () => {
      const response = await send(new DescribeExecutionCommand({ executionArn: arn }));
      if (response.stateMachineArn !== cfg.arn || response.executionArn !== arn) {
        throw new ApiError(404, 'Execution was not found on the configured state machine.');
      }
      return response;
    });
  }

  async function head(key) {
    if (!env.S3_BUCKET_NAME || !incoming.test(key)) return null;
    return cached([env.S3_BUCKET_NAME, 'head', key].join('|'), value => value ? 30000 : 2000, async () => {
      try {
        return await sendS3(new HeadObjectCommand({ Bucket: env.S3_BUCKET_NAME, Key: key }));
      } catch (error) {
        if (gone(error)) return null;
        throw error;
      }
    });
  }

  function identity(execution) {
    const input = parseData(execution.input);
    const detail = input.detail;
    return {
      bucket: input.bucket ?? detail?.bucket?.name,
      key: input.source_key ?? detail?.object?.key,
      etag: stripETag(input.source_etag ?? detail?.object?.etag),
      version: input.source_version_id ?? detail?.object?.['version-id'],
    };
  }

  async function metadata(execution, knownHead) {
    const source = identity(execution);
    const match = typeof source.key === 'string' && source.bucket === env.S3_BUCKET_NAME ? incoming.exec(source.key) : null;
    if (!match) return { ingestionId: null, batchId: null, datasetYear: null, fileName: null, ingestionMethod: null };
    const year = Number(match[1]);
    const suffix = match[2].indexOf('__');
    const attempt = suffix > 0 ? match[2].slice(0, suffix) : '';
    const object = knownHead ?? await head(source.key).catch(() => null);
    const verified = object && (!source.etag || stripETag(object.ETag) === source.etag)
      && (!source.version || object.VersionId === source.version);
    const method = verified ? object.Metadata?.['ingestion-method'] : null;
    return {
      ingestionId: uuid.test(attempt) ? attempt : null,
      batchId: String(year), datasetYear: year,
      fileName: uuid.test(attempt) ? match[2].slice(suffix + 2) : match[2],
      ingestionMethod: ['automated', 'manual'].includes(method) ? method : null,
    };
  }

  async function eventMapping(key, year, object, cfg) {
    const etag = stripETag(object.ETag);
    if (!etag) return null;
    const id = createHash('sha256').update(key + '\0' + etag).digest('hex');
    let body;
    try {
      const outcome = await sendS3(new GetObjectCommand({
        Bucket: env.S3_BUCKET_NAME, Key: `pipeline-results/year=${year}/${id}.json`,
      }));
      body = outcome.Body;
      if (!body || !(outcome.ContentLength > 0 && outcome.ContentLength <= 16384)) return null;
      const data = parseData(await body.transformToString());
      return data.source_key === key && stripETag(data.source_etag) === etag
        && String(data.batch_id) === String(year) && validArn(data.execution, cfg) ? data.execution : null;
    } catch (error) {
      if (gone(error) || ['AccessDenied', 'AccessDeniedException'].includes(error.name)
        || error.$metadata?.httpStatusCode === 403) return null;
      throw error;
    } finally {
      body?.destroy();
    }
  }

  async function resolve(key, year, object, cfg) {
    return cached([cfg.arn, env.S3_BUCKET_NAME, key, object.VersionId, object.ETag].join('|'),
      value => value.arn ? 60000 : 9000, async () => {
        const matches = execution => {
          const source = identity(execution);
          return source.bucket === env.S3_BUCKET_NAME && source.key === key
            && (!source.etag || source.etag === stripETag(object.ETag))
            && (!source.version || source.version === object.VersionId);
        };
        const recorded = await eventMapping(key, year, object, cfg);
        if (recorded) {
          const execution = await describe(recorded, cfg).catch(error => {
            if (gone(error)) return null;
            throw error;
          });
          if (execution && matches(execution)) return { arn: recorded, method: 'event_result' };
        }
        const candidates = [];
        const stored = Date.parse(object.LastModified);
        const oldestStart = Number.isFinite(stored) ? stored - 120000 : now() - 86400000;
        let token;
        for (let page = 0; page < 3; page++) {
          const result = await send(new ListExecutionsCommand({
            stateMachineArn: cfg.arn, maxResults: 15, nextToken: token,
          }));
          const executions = result.executions ?? [];
          candidates.push(...executions.filter(item => validArn(item.executionArn, cfg)
            && Date.parse(item.startDate) >= oldestStart));
          token = executions.some(item => Date.parse(item.startDate) < oldestStart) ? undefined : result.nextToken;
          if (!token) break;
        }
        const exact = [];
        for (const batch of groups([...new Set(candidates.map(item => item.executionArn))], 5)) {
          const results = await Promise.all(batch.map(arn => describe(arn, cfg).catch(error => {
            if (gone(error)) return null;
            throw error;
          })));
          exact.push(...results.filter(item => item && matches(item)));
        }
        if (exact.length === 1 && !token) return { arn: exact[0].executionArn, method: 'execution_input' };
        return { arn: null, ambiguous: exact.length > 1, bounded: !!token };
      });
  }

  async function history(execution) {
    const version = [execution.status, execution.redriveCount, iso(execution.stopDate)].join('|');
    const arn = execution.executionArn;
    const terminal = ['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'ABORTED'].includes(execution.status);
    return cached(arn + '|history|' + version, result => terminal && result.complete ? 60000 : 8000, async () => {
      const snapshot = historySnapshots.get(arn);
      let events = snapshot?.events ?? [];
      let token = snapshot?.token;
      const reverse = !!(events.length && !token);
      const boundary = reverse ? events.at(-1).id : 0;
      const additions = [];
      let contiguous = !reverse;
      for (let page = 0; page < 8; page++) {
        const result = await send(new GetExecutionHistoryCommand({
          executionArn: arn, maxResults: 250, includeExecutionData: true, nextToken: token,
          ...(reverse ? { reverseOrder: true } : {}),
        }));
        const batch = result.events ?? [];
        additions.push(...(reverse ? batch.filter(event => event.id > boundary) : batch));
        token = result.nextToken;
        if (reverse && batch.some(event => event.id <= boundary)) { contiguous = true; token = undefined; }
        if (!token) break;
      }
      if (reverse && !contiguous) {
        // A retained snapshot may be too far behind. Restart the bounded forward
        // scan next time rather than joining a gap to the stage lineage.
        historySnapshots.delete(arn);
        return { events, complete: false };
      }
      events = [...events, ...(reverse ? additions.reverse() : additions)];
      if (historySnapshots.size >= 12 && !historySnapshots.has(arn)) historySnapshots.delete(historySnapshots.keys().next().value);
      // Keep one snapshot per active execution and cap retained raw history per snapshot.
      if (events.length <= 4000) historySnapshots.set(arn, { events, token });
      else historySnapshots.delete(arn);
      const end = events.at(-1)?.type;
      const complete = !token && events[0]?.type === 'ExecutionStarted' && (!terminal || end === `Execution${execution.status.toLowerCase()
        .replace(/(^|_)([a-z])/g, (_, separator, letter) => letter.toUpperCase())}`);
      return { events, complete };
    });
  }

  async function detail(arn, cfg, object) {
    const execution = await describe(arn, cfg);
    const [timeline, meta] = await Promise.all([history(execution), metadata(execution, object)]);
    return {
      ...meta, executionArn: arn, executionId: arn.slice(cfg.prefix.length),
      ...summarizeExecution(execution, timeline.events, timeline.complete,
        { analyticsManifestKey: env.S3_ANALYSIS_PREFIX.replace(/\/+$/, '') + '/_SUCCESS.json' }, now()),
    };
  }

  async function getStatus(ingestionId, objectKey) {
    if (!uuid.test(ingestionId) || typeof objectKey !== 'string' || Buffer.byteLength(objectKey) > 320) {
      throw new ApiError(400, 'Provide a valid ingestion ID and its incoming object key.');
    }
    const match = incoming.exec(objectKey);
    if (!match || !match[2].startsWith(ingestionId + '__') || objectKey.includes('..')) {
      throw new ApiError(400, 'The incoming object key does not match the ingestion ID.');
    }
    if (!env.S3_BUCKET_NAME) throw new ApiError(503, 'Configure S3_BUCKET_NAME for ingestion lookup.');
    const cfg = machine();
    await standard(cfg);
    const object = await head(objectKey);
    if (!object) throw new ApiError(404, 'The incoming object was not found.');
    const year = Number(match[1]);
    const mapping = await resolve(objectKey, year, object, cfg);
    if (mapping.arn) return { ...await detail(mapping.arn, cfg, object), mapping: mapping.method };
    const age = now() - Date.parse(object.LastModified);
    return {
      ingestionId, datasetYear: year, fileName: match[2].slice(38),
      executionArn: null, executionStatus: null, businessOutcome: null, currentStage: null,
      displayStatus: Number.isFinite(age) && age >= 120000 ? 'execution_not_resolved' : 'awaiting_execution',
      mapping: mapping.ambiguous ? 'multiple_exact_matches' : mapping.bounded ? 'bounded_search' : null,
      stages: [], terminal: false, lastUpdatedAt: iso(now()),
    };
  }

  async function getDetails(id) {
    if (typeof id !== 'string' || !executionName.test(id)) throw new ApiError(400, 'Invalid execution ID.');
    const cfg = machine();
    await standard(cfg);
    return detail(cfg.prefix + id, cfg);
  }

  async function list({ limit = '20', status, year, ingestionMethod, nextToken, refresh } = {}) {
    if (typeof limit !== 'string' || !/^(?:[1-9]|1\d|20)$/.test(limit)
      || (status !== undefined && !statuses.has(status))
      || (year !== undefined && (typeof year !== 'string' || !/^20\d{2}$/.test(year)))
      || (ingestionMethod !== undefined && !['manual', 'automated'].includes(ingestionMethod))
      || (refresh !== undefined && refresh !== '1')
      || (nextToken !== undefined && (typeof nextToken !== 'string' || !nextToken.length || nextToken.length > 3096))) {
      throw new ApiError(400, 'Invalid execution history filters.');
    }
    const cfg = machine();
    await standard(cfg);
    const quarantined = status === 'QUARANTINED';
    const result = await cached([cfg.arn, 'list', limit, status, nextToken].join('|'), 4000, () =>
      send(new ListExecutionsCommand({
        stateMachineArn: cfg.arn, maxResults: Number(limit), nextToken,
        statusFilter: quarantined ? 'SUCCEEDED' : status === 'PENDING_REDRIVE' ? undefined : status,
      })), refresh === '1');
    const items = [];
    for (const batch of groups((result.executions ?? []).filter(item => validArn(item.executionArn, cfg)), 4)) {
      items.push(...await Promise.all(batch.map(async item => {
        const execution = await describe(item.executionArn, cfg).catch(error => {
          if (gone(error)) return null;
          throw error;
        });
        if (!execution) return null;
        const output = parseData(execution.output);
        const meta = await metadata(execution);
        let businessOutcome = null;
        let displayStatus = null;
        // An explicit quarantine filter needs branch evidence. For the general list,
        // inspect only successful executions with an unresolved outcome.
        if (execution.status === 'SUCCEEDED') {
          if (['DUPLICATE_SKIPPED', 'EVENT_ALREADY_HANDLED'].includes(output.check?.outcome)) businessOutcome = output.check.outcome;
          else if (output.check?.status === 'ALREADY_PROCESSED') businessOutcome = 'DUPLICATE_SKIPPED';
          else if (output.status === 'SUCCESS' && output.manifest_key) businessOutcome = 'PUBLISHED';
          else {
            const tracked = await detail(item.executionArn, cfg);
            ({ businessOutcome, displayStatus } = tracked);
          }
        }
        return {
          ...meta, executionId: item.name ?? item.executionArn.slice(cfg.prefix.length),
          executionStatus: execution.status, businessOutcome, displayStatus,
          startedAt: iso(execution.startDate), stoppedAt: iso(execution.stopDate),
          durationMs: execution.startDate && (execution.stopDate || execution.status === 'RUNNING')
            ? Math.max(0, (execution.stopDate ? Date.parse(execution.stopDate) : now()) - Date.parse(execution.startDate)) : null,
        };
      })));
    }
    return {
      items: items.filter(item => item && (quarantined ? item.businessOutcome === 'QUARANTINED' : !status || item.executionStatus === status)
        && (!year || item.datasetYear === Number(year)) && (!ingestionMethod || item.ingestionMethod === ingestionMethod))
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)),
      nextToken: result.nextToken ?? null, filtersApplyToPage: !!(quarantined || year || ingestionMethod || status === 'PENDING_REDRIVE'),
    };
  }

  return { getStatus, getDetails, list };
}

function* groups(items, size) {
  for (let offset = 0; offset < items.length; offset += size) yield items.slice(offset, offset + size);
}

export const pipeline = makePipelineService();
export { awsError };
