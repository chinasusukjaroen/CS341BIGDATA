import { AlertCircle, CheckCheck, CheckCircle2, Circle, Clock3, LoaderCircle, RefreshCw, SkipForward, Workflow } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePipelineStatus } from '../../hooks/usePipelineStatus.js';
import { fetchExecutionPage } from '../../services/pipelineApi.js';

const card = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const secondary = 'rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50';
const control = 'min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const words = value => value?.replaceAll('_', ' ').toLowerCase() ?? 'Unknown';
const dateTime = value => value ? new Date(value).toLocaleString() : 'Not available';
function duration(ms) {
  if (!Number.isFinite(ms)) return 'Not available';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours && `${hours}h`, minutes && `${minutes}m`, (!hours || seconds % 60) && `${seconds % 60}s`]
    .filter(Boolean).join(' ');
}

const messages = {
  awaiting_execution: 'File stored. Waiting for EventBridge to start the pipeline.',
  execution_not_resolved: 'The execution could not be resolved. Refresh to search again.',
  waiting_for_year: 'Another execution is processing this dataset year. Waiting for the year lock.',
  quarantined: 'Dataset validation failed. The file was quarantined.',
  completed: 'Dataset processed and published successfully. Analytics are ready.',
  published_analytics_failed: 'The dataset was published, but analytics generation failed.',
  unknown: 'The available execution data does not confirm the outcome.',
};

const icons = {
  completed: [CheckCircle2, 'text-green-700'],
  running: [LoaderCircle, 'text-blue-700'],
  retrying: [LoaderCircle, 'text-blue-700'],
  waiting: [Clock3, 'text-amber-700'],
  failed: [AlertCircle, 'text-red-700'],
  skipped: [SkipForward, 'text-slate-500'],
};

const alreadyProcessed = data => ['DUPLICATE_SKIPPED', 'EVENT_ALREADY_HANDLED', 'ALREADY_PROCESSED']
  .includes(data.businessOutcome) || data.displayStatus === 'duplicate_skipped';

function AlreadyProcessedSummary({ data, stages }) {
  const checkDuration = stages.find(stage => stage.id === 'Check_batch' && stage.status === 'completed')?.durationMs;
  return (
    <div className="mt-2 rounded-lg border border-teal-200 bg-teal-50 p-4">
      <div role="status" className="flex items-start gap-3">
        <CheckCheck aria-hidden="true" size={22} className="shrink-0 text-teal-800" />
        <div>
          <p className="font-semibold text-teal-950">Already processed</p>
          <p className="text-sm text-slate-700">
            {data.businessOutcome === 'EVENT_ALREADY_HANDLED'
              ? 'This upload event was already handled.'
              : 'This dataset has already been published.'}
            {' '}No changes were made to the existing dataset.
          </p>
        </div>
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700">
        <div><dt>Completed stages</dt><dd className="font-semibold">{stages.filter(stage => stage.status === 'completed').length}</dd></div>
        <div><dt>Skipped stages</dt><dd className="font-semibold">{stages.filter(stage => stage.status === 'skipped').length}</dd></div>
        <div>
          <dt>{checkDuration != null ? 'Check duration' : 'Execution duration'}</dt>
          <dd className="font-semibold">{duration(checkDuration ?? data.durationMs)}</dd>
        </div>
      </dl>
    </div>
  );
}

function Timeline({ data }) {
  const { stages = [], progress, currentStage } = data;
  const duplicate = alreadyProcessed(data);
  if (!stages.length && !duplicate) return null;
  const groups = [];
  for (const stage of stages) {
    const skipped = duplicate && stage.status === 'skipped';
    const last = groups.at(-1);
    if (skipped && last?.skipped) last.stages.push(stage);
    else groups.push({ skipped, stages: [stage] });
  }
  function renderStage(stage) {
    const [Icon, color] = icons[stage.status] ?? [Circle, 'text-slate-500'];
    return (
      <li key={stage.id} aria-current={stage.id === currentStage ? 'step' : undefined}
        className={`flex items-start gap-3 rounded-lg border p-3 ${stage.id === currentStage ? 'border-blue-300 bg-blue-50' : 'border-slate-200'}`}>
        <Icon aria-hidden="true" size={19} className={`mt-0.5 shrink-0 ${color}`} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{stage.name}</p>
          <p className="text-sm text-slate-600">{stage.component} · {stage.description}</p>
          <p className={`mt-1 text-sm capitalize ${color}`}>
            {words(stage.status)}{stage.durationMs != null && ` · ${duration(stage.durationMs)}`}
            {stage.attemptCount != null && ` · ${stage.attemptCount} attempt${stage.attemptCount === 1 ? '' : 's'}`}
          </p>
          {stage.error?.reason && <p className="mt-1 text-sm">{stage.error.reason}</p>}
        </div>
      </li>
    );
  }
  return (
    <div className="mt-6">
      <h3 className="font-semibold">Processing progress</h3>
      {duplicate ? <AlreadyProcessedSummary data={data} stages={stages} /> : (
        <>
          <p className="mt-1 text-sm text-slate-600">
            {progress.completedStages} / {progress.totalStages} main stages completed
          </p>
          <progress aria-label="Completed processing stages" value={progress.completedStages} max={progress.totalStages}
            className="mt-2 h-2.5 w-full accent-teal-700" />
        </>
      )}
      {groups.length > 0 && <>
        <h3 className="mt-5 font-semibold">Execution timeline</h3>
        <ol className="mt-3 space-y-2">
          {groups.map(({ skipped, stages: group }, index) => skipped ? (
            <li key={group[0].id}>
              <details className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-slate-800">
                  <SkipForward aria-hidden="true" size={16} className="mr-2 inline text-slate-500" />
                  {group.length} {index === groups.length - 1 ? 'remaining ' : ''}{group.length === 1 ? 'stage' : 'stages'} skipped
                </summary>
                <p className="mt-2 text-sm text-slate-600">Reprocessing was not required.</p>
                <ol className="mt-2 space-y-2">{group.map(renderStage)}</ol>
              </details>
            </li>
          ) : renderStage(group[0]))}
        </ol>
      </>}
    </div>
  );
}

function Summary({ data, selection }) {
  const [time, setTime] = useState(Date.now);
  useEffect(() => {
    if (data.executionStatus !== 'RUNNING') return;
    const timer = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [data.executionStatus]);
  const started = Date.parse(data.startedAt);
  const liveDuration = data.executionStatus === 'RUNNING' && Number.isFinite(started)
    ? Math.max(0, time - started) : data.durationMs;
  const current = data.stages?.find(stage => stage.id === data.currentStage);
  const waitStarted = Date.parse(data.waitingSince);
  const facts = [
    ['Dataset year', data.datasetYear ?? selection.year], ['Filename', data.fileName ?? selection.fileName],
    ['Ingestion method', data.ingestionMethod ?? selection.ingestionMethod], ['Batch ID', data.batchId],
    ['Execution ID', data.executionId], ['AWS status', data.executionStatus], ['Business outcome', words(data.businessOutcome)],
    ['Current stage', current?.name], ['Started', dateTime(data.startedAt)], ['Stopped', dateTime(data.stoppedAt)],
    [data.executionStatus === 'RUNNING' ? 'Elapsed time' : 'Duration', duration(liveDuration)],
    ['Publication', words(data.publicationStatus)], ['Analytics', words(data.analyticsStatus)], ['Last updated', dateTime(data.lastUpdatedAt)],
  ];
  return (
    <>
      {!alreadyProcessed(data) && <p role="status" className="mt-4 font-semibold text-teal-950">
        {messages[data.displayStatus] ?? `Pipeline status · ${words(data.displayStatus)}`}
      </p>}
      {data.publicationRecovered && <p className="mt-1 text-sm text-slate-600">
        Publication recovered from the previously committed Iceberg snapshot.
      </p>}
      {data.mapping === 'multiple_exact_matches' && <p className="mt-1 text-sm text-slate-600">
        Multiple executions match this object. A primary execution has not been confirmed.
      </p>}
      {Number.isFinite(waitStarted) && <p className="mt-1 text-sm text-amber-900">Current wait · {duration(Math.max(0, time - waitStarted))}</p>}
      {data.historyPartial && <p role="status" className="mt-2 text-sm text-amber-900">Execution history is incomplete. Unverified stages are shown as unknown.</p>}
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="font-medium text-slate-800">{label}</dt>
            <dd className="wrap-anywhere text-slate-600">{value ?? 'Unknown'}</dd>
          </div>
        ))}
      </dl>
      <Timeline data={data} />
      {data.quarantine && (
        <details className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Quarantine details</summary>
          <dl className="mt-2 grid gap-2">
            <div><dt>Stage</dt><dd>{data.quarantine.failedStage ?? 'Unknown'}</dd></div>
            <div><dt>Time</dt><dd>{dateTime(data.quarantine.at)}</dd></div>
            <div><dt>Reason</dt><dd>{data.quarantine.reason ?? 'Not available'}</dd></div>
            <div><dt>Validation errors</dt><dd>{data.quarantine.errors.join(', ') || 'Not available'}</dd></div>
            <div><dt>Quarantine object</dt><dd className="wrap-anywhere">{data.quarantine.objectKey ?? 'Not available'}</dd></div>
          </dl>
        </details>
      )}
      {data.error && (
        <details className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Execution error details</summary>
          <p className="mt-2">{data.error.message}</p>
          <p>{data.error.stage ?? 'Stage unavailable'} · {data.error.type ?? 'Error type unavailable'} · {dateTime(data.error.at)}</p>
          {data.error.reason && <p>{data.error.reason}</p>}
        </details>
      )}
      {data.analyticsStatus === 'ready' && <Link to="/" className="mt-4 inline-block font-semibold text-teal-800 underline">View Dashboard</Link>}
    </>
  );
}

export function PipelineExecution({ references, selection, onSelect, onCompletion }) {
  const monitor = usePipelineStatus(selection);
  const execution = monitor.data;
  useEffect(() => {
    if (execution?.terminal && execution.executionId) onCompletion(execution);
  }, [execution, onCompletion]);

  return (
    <section className={card} aria-labelledby="pipeline-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="pipeline-title" className="flex items-center gap-2 text-lg font-semibold">
          <Workflow aria-hidden="true" size={21} className="text-teal-800" /> Pipeline Execution
        </h2>
        {selection && <div className="flex flex-wrap gap-2">
          <button type="button" onClick={monitor.refresh} className={secondary} disabled={monitor.loading}>
            <RefreshCw size={14} aria-hidden="true" className="mr-2 inline" />{monitor.paused ? 'Resume monitoring' : 'Refresh status'}
          </button>
          {!monitor.paused && !monitor.stopped && <button type="button" className={secondary} onClick={monitor.pause}>Pause monitoring</button>}
        </div>}
      </div>
      {references.length > 0 && (
        <label className="mt-4 flex flex-col gap-1 text-sm font-medium">
          Recent ingestion attempts
          <select className={control} value={selection?.kind === 'ingestion' ? selection.id : ''}
            onChange={event => onSelect(references.find(item => item.id === event.target.value))}>
            <option value="" disabled>Select an ingestion</option>
            {references.map(item => <option key={item.id} value={item.id}>
              {item.year} · {item.fileName} · {item.id.slice(0, 8)}
            </option>)}
          </select>
        </label>
      )}
      {!selection && <p className="mt-3 text-sm text-slate-600">Import or upload a dataset, or select an execution from history.</p>}
      {selection && <h3 className="mt-4 font-semibold">{selection.kind === 'ingestion' ? 'Current execution' : 'Execution details'}</h3>}
      {selection && !monitor.data && !monitor.error && <p role="status" className="mt-3 text-sm text-slate-600">Loading execution status…</p>}
      {monitor.error && <p role="alert" className="mt-3 text-sm text-red-800">
        {monitor.error}{monitor.data && ' Showing the last confirmed response.'}
      </p>}
      {monitor.paused && <p role="status" className="mt-3 text-sm text-slate-600">Monitoring is paused.</p>}
      {monitor.data && <Summary key={monitor.data.executionArn ?? selection.id} data={monitor.data} selection={selection} />}
    </section>
  );
}

export function ExecutionHistory({ onSelect, historyRevision }) {
  const [filters, setFilters] = useState({ status: '', year: '', ingestionMethod: '' });
  const [pages, setPages] = useState([null]);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({});
  const handledRefresh = useRef(null);
  const token = pages.at(-1);
  const { status, year, ingestionMethod } = filters;

  useEffect(() => {
    const controller = new AbortController();
    const queryKey = JSON.stringify([status, year, ingestionMethod, token]);
    const refreshKey = `${revision}:${historyRevision}`;
    const refresh = handledRefresh.current !== null && handledRefresh.current !== refreshKey;
    handledRefresh.current = refreshKey;
    setState(previous => ({ queryKey, loading: true, data: previous.queryKey === queryKey ? previous.data : undefined }));
    const params = { ...(status ? { status } : {}), ...(year ? { year } : {}),
      ...(ingestionMethod ? { ingestionMethod } : {}), ...(token ? { nextToken: token } : {}), ...(refresh && { refresh: '1' }) };
    fetchExecutionPage(params, controller.signal).then(data => {
      if (!controller.signal.aborted) setState({ queryKey, data });
    }).catch(error => {
      if (!controller.signal.aborted) setState(previous => ({ ...previous, loading: false,
        error: error.response?.data?.message || 'Unable to load execution history.' }));
    });
    return () => controller.abort();
  }, [status, year, ingestionMethod, token, revision, historyRevision]);

  return (
    <section className={card} aria-labelledby="history-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="history-title" className="text-lg font-semibold">Execution History</h2>
        <button type="button" className={secondary} onClick={() => { setPages([null]); setRevision(value => value + 1); }}>Refresh history</button>
      </div>
      <form className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        setPages([null]);
        setFilters({ status: fields.get('status'), year: fields.get('year'), ingestionMethod: fields.get('ingestionMethod') });
      }}>
        <label className="flex flex-col gap-1 text-sm">Status
          <select name="status" className={control}>
            <option value="">All statuses</option>
            {['RUNNING', 'SUCCEEDED', 'FAILED', 'TIMED_OUT', 'ABORTED', 'QUARANTINED'].map(value =>
              <option value={value} key={value}>{words(value)}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">Dataset year
          <input name="year" type="text" inputMode="numeric" maxLength={4} pattern="20[0-9]{2}" placeholder="All years" className={control} />
        </label>
        <label className="flex flex-col gap-1 text-sm">Ingestion method
          <select name="ingestionMethod" className={control}><option value="">All methods</option><option value="automated">Automated</option>
            <option value="manual">Manual</option></select>
        </label>
        <button className={secondary}>Apply filters</button>
      </form>
      {state.loading && <p role="status" className="mt-4 text-sm text-slate-600">Loading execution history…</p>}
      {state.error && <p role="alert" className="mt-4 text-sm text-red-800">{state.error}</p>}
      {state.data && <>
        {state.data.filtersApplyToPage && <p className="mt-3 text-sm text-slate-600">Filters apply to each AWS page. More matches may appear on later pages.</p>}
        {!state.data.items.length ? <p className="mt-4 text-sm text-slate-600">No executions match on this page.</p> : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[42rem] text-left text-sm">
              <thead className="bg-slate-50 text-slate-700"><tr>
                {['Year', 'Filename', 'Method', 'Started', 'Duration', 'AWS status', 'Outcome', 'Details'].map(column =>
                  <th scope="col" key={column} className="p-2">{column}</th>)}
              </tr></thead>
              <tbody>{state.data.items.map(item => <tr key={item.executionId} className="border-b border-slate-200">
                <td className="p-2">{item.datasetYear ?? 'Not available'}</td>
                <td className="max-w-40 wrap-anywhere p-2">{item.fileName ?? 'Unknown'}</td>
                <td className="p-2 capitalize">{item.ingestionMethod ?? 'Unknown'}</td>
                <td className="p-2">{dateTime(item.startedAt)}</td>
                <td className="p-2">{duration(item.durationMs)}</td>
                <td className="p-2 capitalize">{words(item.executionStatus)}</td>
                <td className="p-2 capitalize">{words(item.businessOutcome)}</td>
                <td className="p-2">
                  <button aria-label={`View details for ${item.executionId}`} className="font-semibold text-teal-800 underline"
                    type="button" onClick={() => onSelect({ kind: 'execution', id: item.executionId, ...item })}>View</button>
                </td>
              </tr>)}</tbody>
            </table>
          </div>
        )}
        <div className="mt-4 flex gap-2">
          <button type="button" className={secondary} disabled={pages.length === 1} onClick={() => setPages(values => values.slice(0, -1))}>Previous</button>
          <button type="button" className={secondary} disabled={!state.data.nextToken}
            onClick={() => setPages(values => [...values, state.data.nextToken])}>Next</button>
        </div>
      </>}
    </section>
  );
}
