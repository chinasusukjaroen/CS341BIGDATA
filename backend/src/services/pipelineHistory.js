export const stages = [
  ['Check_batch', 'Check Batch', 'check_batch', 'Verify raw identity and check for duplicates.'],
  ['Validate_batch', 'Validate Dataset', 'validate_batch', 'Check dates, stations and workbook quality.'],
  ['Fetch_weather', 'Fetch Weather', 'fetch_weather', 'Retrieve weather observations.'],
  ['Validate_weather', 'Validate Weather', 'validate_weather', 'Verify weather coverage and values.'],
  ['Transform_batch', 'Transform Dataset', 'transform_batch', 'Combine PM2.5 and weather observations.'],
  ['Verify_batch', 'Verify Dataset', 'verify_batch', 'Verify the staged dataset.'],
  ['PublishIceberg', 'Publish to Iceberg', 'Iceberg publisher', 'Write the verified Iceberg partition.'],
  ['FinalizeIceberg', 'Finalize Publication', 'finalize_iceberg', 'Verify the publication and its receipt.'],
  ['Analysis_batch', 'Generate Analytics', 'analysis_batch', 'Publish the analytics output.'],
];
const waiting = ['WaitForYear', 'Wait for Year Lock', 'Step Functions', 'Wait for another execution of this year.'];
const quarantine = ['Quarantine_batch', 'Quarantine Dataset', 'quarantine_batch', 'Record the rejected dataset.'];
const stageNames = new Set([...stages, waiting, quarantine].map(([id]) => id));

export function parseData(value) {
  try {
    const data = typeof value === 'string' ? JSON.parse(value) : value;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return data.Payload && typeof data.Payload === 'object' ? data.Payload : data;
  } catch {
    return {};
  }
}

export const iso = value => {
  const date = value == null ? null : new Date(value);
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
const elapsed = (start, stop) => start && stop && Date.parse(stop) >= Date.parse(start)
  ? Date.parse(stop) - Date.parse(start) : null;

const reasonPatterns = /^(?:INSUFFICIENT_VALID_STATIONS|NO_BMR_STATIONS_WITH_VALID_DATES|NO_BMR_STATIONS|UNREADABLE_SOURCE_FILE|COVERAGE_REGRESSION|DUPLICATE_[A-Z_]+|MISSING_[A-Z_]+|INVALID_[A-Z_]+|WRONG_YEAR|EMPTY_WEATHER|WEATHER_KEY_NOT_IN_PM|UNEXPLAINED_MISSING_WEATHER)$/;
const knownInputErrors = new Set(['Input must be a JSON object', 'bucket is required', 'source_key is required',
  'Invalid source_key format or year mismatch', 'Step Functions execution context is required', 'Source file does not exist in S3']);
export function safeReason(value) {
  return typeof value === 'string' && value.length < 80 && reasonPatterns.test(value) ? value : null;
}

function eventError(event) {
  const detail = event[Object.keys(event).find(key => /EventDetails$/.test(key))] ?? {};
  const cause = parseData(detail.cause);
  const allowed = /^[a-z][a-z0-9_.-]{0,79}$/i;
  const type = typeof detail.error === 'string' && allowed.test(detail.error)
    && !/AKIA|ASIA|token|secret|credential/i.test(detail.error) ? detail.error : null;
  const rawReason = cause.errorMessage ?? detail.cause;
  const reason = safeReason(rawReason)
    ?? (typeof rawReason === 'string' && rawReason.startsWith('COVERAGE_REGRESSION:') ? 'COVERAGE_REGRESSION' : null);
  return { type, reason, at: iso(event.timestamp) };
}

export function summarizeExecution(execution, events, complete, metadata = {}, now = Date.now()) {
  const states = new Set();
  const visits = new Map();
  const lineage = new Map();
  let current = null;
  let lastFailure = null;
  let executionError = null;

  for (const event of events) {
    const { type } = event;
    const start = type.endsWith('StateEntered');
    let visit = lineage.get(event.previousEventId);
    if (type === 'ExecutionRedriven') {
      current = null;
      lastFailure = null;
      executionError = null;
    }
    if (start) {
      const detail = event.stateEnteredEventDetails ?? {};
      states.add(detail.name);
      visit = null;
      if (stageNames.has(detail.name)) {
        visit = { id: detail.name, start: iso(event.timestamp), stop: null, count: 0,
          failedAttempts: 0, failed: false, succeeded: false, input: parseData(detail.input), output: {}, error: null };
        const group = visits.get(visit.id) ?? [];
        group.push(visit);
        visits.set(visit.id, group);
        current = visit;
      }
    }
    lineage.set(event.id, visit);
    if (visit) {
      if (['TaskScheduled', 'LambdaFunctionScheduled', 'ActivityScheduled'].includes(type)) {
        if (visit.id === 'PublishIceberg') {
          const resource = event.taskScheduledEventDetails?.resourceType;
          if (resource === 'glue') visit.component = 'Glue';
          if (resource === 'lambda' || type === 'LambdaFunctionScheduled') visit.component = 'AWS Lambda + PyIceberg';
        }
        visit.count++;
        visit.failed = false;
        visit.succeeded = false;
        visit.error = null;
        visit.stop = null;
      }
      if (/^(Task|LambdaFunction|Activity)(Failed|TimedOut|StartFailed|ScheduleFailed|SubmitFailed|Aborted)$/.test(type)) {
        visit.failed = true;
        visit.stop = iso(event.timestamp);
        visit.failedAttempts++;
        visit.error = eventError(event);
        lastFailure = visit;
      }
      if (['TaskSucceeded', 'LambdaFunctionSucceeded', 'ActivitySucceeded'].includes(type)) {
        visit.succeeded = true;
        visit.failed = false;
        visit.error = null;
      }
      if (type.endsWith('StateExited')) {
        visit.stop = iso(event.timestamp);
        visit.exited = true;
        visit.output = parseData(event.stateExitedEventDetails?.output);
        if (visit.id === 'WaitForYear') visit.succeeded = true;
      }
    }
    if (['ExecutionFailed', 'ExecutionTimedOut', 'ExecutionAborted'].includes(type)) {
      executionError = eventError(event);
    }
  }

  const status = execution.status ?? null;
  const running = status === 'RUNNING';
  const terminal = ['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'ABORTED'].includes(status);
  const output = parseData(execution.output);
  const latest = id => visits.get(id)?.at(-1);
  const completed = id => !!(latest(id)?.succeeded && latest(id)?.exited);
  const publication = latest('PublishIceberg');
  const publisherResult = publication?.output.publish_result;
  const lambdaPublisher = publication?.component === 'AWS Lambda + PyIceberg' || publisherResult != null;
  const lambdaCommitted = publisherResult?.publisher === 'lambda-pyiceberg'
    && publisherResult.status === 'COMMITTED' && /^[1-9]\d{0,18}$/.test(publisherResult.snapshot_id ?? '')
    && typeof publisherResult.receipt_key === 'string' && publisherResult.receipt_key.startsWith('iceberg-publish-receipts/');
  const icebergCommitted = completed('PublishIceberg') && (!lambdaPublisher || lambdaCommitted);
  const check = latest('Check_batch')?.output.check ?? output.check;
  const isDuplicate = status === 'SUCCEEDED' && (states.has('StopAtAlreadyProcessed')
    || ['DUPLICATE_SKIPPED', 'EVENT_ALREADY_HANDLED'].includes(check?.outcome) || check?.status === 'ALREADY_PROCESSED');
  const quarantineVisit = latest('Quarantine_batch');
  const quarantineResult = quarantineVisit?.output.quarantine ?? output.quarantine ?? quarantineVisit?.output;
  const quarantineFailed = ['FAILED', 'ERROR', 'NOT_PASSED'].includes(quarantineResult?.status);
  const quarantined = status === 'SUCCEEDED' && states.has('Quarantined')
    && completed('Quarantine_batch') && !quarantineFailed;
  const finalize = latest('FinalizeIceberg');
  const published = lambdaPublisher
    ? icebergCommitted && completed('FinalizeIceberg') && finalize?.output.verify?.publish_status === 'PUBLISHED'
    : completed('FinalizeIceberg') || output.verify?.publish_status === 'PUBLISHED'
      || (status === 'SUCCEEDED' && states.has('Published'));
  const analysis = latest('Analysis_batch')?.output ?? output;
  const analyticsReady = published && completed('Analysis_batch') && analysis.status === 'SUCCESS'
    && typeof analysis.manifest_key === 'string' && analysis.manifest_key === metadata.analyticsManifestKey
    && status === 'SUCCEEDED';
  const validation = quarantineVisit?.input.validation ?? latest('Validate_batch')?.output.validation;
  const weatherValidation = latest('Validate_weather')?.output.weather_validation;
  const safeErrors = Array.isArray(validation?.errors) ? validation.errors.map(safeReason).filter(Boolean).slice(0, 10) : [];
  const validationRejected = validation?.status === 'NOT_PASSED';
  const weatherRejected = weatherValidation?.status === 'FAILED' || states.has('WeatherFetchFailed');
  const analysisFailed = !!(latest('Analysis_batch')?.failed || (terminal && status !== 'SUCCEEDED' && current?.id === 'Analysis_batch'));

  let businessOutcome = null;
  if (isDuplicate) businessOutcome = check?.outcome === 'EVENT_ALREADY_HANDLED' ? 'EVENT_ALREADY_HANDLED' : 'DUPLICATE_SKIPPED';
  else if (quarantined) businessOutcome = 'QUARANTINED';
  else if (published && analysisFailed) businessOutcome = 'ANALYTICS_FAILED';
  else if (published) businessOutcome = 'PUBLISHED';
  else if (['FAILED', 'TIMED_OUT', 'ABORTED'].includes(status)) {
    if (lastFailure?.failed && ['PublishIceberg', 'FinalizeIceberg'].includes(lastFailure.id)) businessOutcome = 'PUBLICATION_FAILED';
    else if (states.has('InvalidInput') || validationRejected || weatherRejected) businessOutcome = 'VALIDATION_FAILED';
  }
  const displayStatus = isDuplicate ? 'duplicate_skipped' : quarantined ? 'quarantined'
    : businessOutcome === 'ANALYTICS_FAILED' ? 'published_analytics_failed'
      : running ? complete && current?.id === 'WaitForYear' && !current.exited ? 'waiting_for_year' : 'running'
        : analyticsReady ? 'completed'
          : ['FAILED', 'TIMED_OUT', 'ABORTED'].includes(status) ? status.toLowerCase() : 'unknown';

  const definitions = [...stages];
  if (visits.has('WaitForYear')) definitions.splice(1, 0, waiting);
  if (quarantineVisit) definitions.splice(definitions.findIndex(([id]) => id === 'Fetch_weather'), 0, quarantine);
  const resultStages = definitions.map(([id, name, component, description]) => {
    const group = visits.get(id) ?? [];
    const last = group.at(-1);
    const rejected = (id === 'Validate_batch' && validationRejected)
      || (id === 'Validate_weather' && weatherValidation?.status === 'FAILED')
      || (id === 'Fetch_weather' && last?.output.fetch?.status === 'FAILED')
      || (id === 'Check_batch' && check?.status === 'INVALID_INPUT');
    let state = 'unknown';
    if (!last) state = !complete ? 'unknown' : terminal ? isDuplicate ? 'skipped' : 'not_executed' : 'pending';
    else if (rejected) state = 'failed';
    else if (id === 'Quarantine_batch' && quarantineFailed) state = 'failed';
    else if (id === 'Check_batch' && last.output.check?.status === 'WAIT_FOR_YEAR') state = running ? 'waiting' : 'not_executed';
    else if (last.succeeded && last.exited && (id !== 'PublishIceberg' || icebergCommitted)) state = 'completed';
    else if (running && complete && last === current && id === 'WaitForYear' && !last.exited) state = 'waiting';
    else if (running && complete && last === current && !last.exited) {
      state = last.failed ? 'unknown' : last.count > 1 && last.failedAttempts ? 'retrying' : 'running';
    } else if (last.failed) state = 'failed';
    else if (terminal && last === current && status !== 'SUCCEEDED') state = 'failed';
    const reason = id === 'Check_batch' && knownInputErrors.has(check?.reason) ? check.reason
      : id === 'Validate_batch' ? safeErrors[0]
        : id === 'Validate_weather' ? Object.keys(weatherValidation?.error_counts ?? {}).find(safeReason) : null;
    const durations = group.map(item => elapsed(item.start, item.stop));
    return {
      id, name, component: last?.component ?? (id === 'PublishIceberg' && last?.output.glue_publish_result ? 'Glue'
        : id === 'PublishIceberg' && lambdaPublisher ? 'AWS Lambda + PyIceberg' : component), description, status: state,
      startedAt: group[0]?.start ?? null, stoppedAt: last?.stop ?? null,
      durationMs: durations.length && durations.every(value => value != null)
        ? durations.reduce((sum, value) => sum + value, 0) : null,
      attemptCount: group.length ? group.reduce((sum, item) => sum + (item.count || 1), 0) : null,
      error: state === 'failed' ? last?.error ?? (reason ? { reason, at: last?.stop } : null) : null,
    };
  });
  const failedStage = (lastFailure?.failed && (terminal || lastFailure !== current)) ? lastFailure.id
    : resultStages.findLast(stage => stage.status === 'failed')?.id ?? null;
  const stageError = resultStages.find(stage => stage.id === failedStage)?.error;
  const quarantineKey = quarantineResult?.quarantine_key ?? quarantineResult?.quarantine_object_key;
  const startedAt = iso(execution.startDate);
  const stoppedAt = iso(execution.stopDate);
  return {
    executionStatus: status, businessOutcome, displayStatus,
    terminal, historyPartial: !complete,
    currentStage: running && complete && !current?.exited ? current?.id ?? null : null,
    startedAt, stoppedAt, durationMs: elapsed(startedAt, stoppedAt ?? (running ? iso(now) : null)),
    waitingSince: displayStatus === 'waiting_for_year' ? current.start : null,
    progress: { completedStages: resultStages.filter(stage => stages.some(([id]) => id === stage.id) && stage.status === 'completed').length,
      totalStages: stages.length },
    stages: resultStages,
    publicationStatus: published ? 'published' : icebergCommitted ? 'committed'
      : (quarantined || isDuplicate) ? 'not_published' : null,
    publicationRecovered: icebergCommitted && lambdaCommitted && publisherResult.recovered === true,
    analyticsStatus: analyticsReady ? 'ready' : analysisFailed ? 'failed'
      : running && complete && current?.id === 'Analysis_batch' ? 'running' : null,
    analyticsManifestKey: analyticsReady ? analysis.manifest_key : null,
    quarantine: quarantined ? {
      failedStage: validationRejected ? 'Validate_batch' : weatherValidation?.status === 'FAILED' ? 'Validate_weather' : null,
      at: quarantineVisit.stop, errors: safeErrors,
      reason: safeReason(quarantineResult?.reason),
      objectKey: typeof quarantineKey === 'string' && /^quarantine\/[a-z0-9_./= -]{1,250}$/i.test(quarantineKey)
        && !quarantineKey.includes('..') ? quarantineKey : null,
    } : null,
    error: executionError || ['FAILED', 'TIMED_OUT', 'ABORTED'].includes(status) ? {
      ...(stageError ?? executionError ?? {}), stage: failedStage,
      message: 'Step Functions reported an unsuccessful execution.',
    } : null,
    lastUpdatedAt: iso(now),
  };
}
