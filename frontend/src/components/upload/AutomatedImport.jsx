import { CloudDownload, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAnalytics } from '../../hooks/useAnalytics.js';
import { fetchImportSources, importDataset } from '../../services/import.service.js';

export default function AutomatedImport({ blocked, begin, finish, onResult }) {
  const [sources, setSources] = useState(null);
  const [year, setYear] = useState(null);
  const [loadingError, setLoadingError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const active = useRef(null);
  const attemptId = useRef(null);
  const [busy, setBusy] = useState(false);
  const analytics = useAnalytics('metadata', 0);

  useEffect(() => {
    const controller = new AbortController();
    fetchImportSources(controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setSources(data);
      setYear(previous => previous ?? data[0]?.year);
    }).catch(() => {
      if (!controller.signal.aborted) setLoadingError('Could not load dataset sources.');
    });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => () => active.current?.abort(), []);

  const source = sources?.find(item => item.year === year);

  async function start(event, retry = false) {
    event.preventDefault();
    if (!source || !begin()) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFeedback(null);
    onResult(null);
    try {
      if (!retry || !attemptId.current) attemptId.current = globalThis.crypto.randomUUID();
      const result = await importDataset(source.year, attemptId.current, controller.signal);
      if (controller.signal.aborted) return;
      setSources(list => list.map(item => item.year === result.year ? { ...item, availability: 'verified' } : item));
      onResult(result);
    } catch (error) {
      if (controller.signal.aborted) return;
      const payload = error.response?.data;
      const status = payload?.code ?? (!error.response ? 'UNKNOWN_UPLOAD_OUTCOME' : 'IMPORT_FAILED');
      setFeedback({
        status,
        message: payload?.message ?? (status === 'UNKNOWN_UPLOAD_OUTCOME'
          ? 'The server did not confirm the import. Check the stored object or pipeline status before retrying.'
          : 'The dataset could not be imported.'),
      });
      if (status === 'SOURCE_UNAVAILABLE' || status === 'INVALID_WORKBOOK') {
        setSources(list => list.map(item => item.year === source.year ? { ...item, availability: 'unavailable' } : item));
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
      finish();
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="import-title">
      <div className="flex items-center gap-2">
        <CloudDownload size={22} className="text-teal-800" aria-hidden="true" />
        <h2 id="import-title" className="text-lg font-semibold">Import from Air4Thai</h2>
      </div>
      {!sources && !loadingError && <p role="status" className="mt-4 text-sm text-slate-600">Loading dataset sources…</p>}
      {loadingError && (
        <div className="mt-4">
          <p role="alert" className="text-sm text-red-800">{loadingError}</p>
          <button type="button" className="mt-2 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-semibold"
            onClick={() => { setLoadingError(''); setAttempt(value => value + 1); }}>Retry sources</button>
        </div>
      )}
      {sources?.length === 0 && <p className="mt-4 text-sm text-slate-600">There are no configured Air4Thai datasets.</p>}
      {source && (
        <form className="mt-4 space-y-4" onSubmit={start}>
          <label className="flex max-w-xs flex-col gap-1 text-sm font-semibold text-slate-700">
            Dataset year
            <select value={year} disabled={busy} onChange={event => {
              setYear(Number(event.target.value));
              setFeedback(null);
              onResult(null);
              attemptId.current = null;
            }} className="rounded-lg border border-slate-300 bg-white px-3 py-2">
              {sources.map(({ year, legacyLayout }) =>
                <option key={year} value={year}>{year}{legacyLayout ? ' · legacy workbook' : ''}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
            Source URL
            <input readOnly value={source.sourceUrl} className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-normal" />
          </label>
          <p className="text-sm text-slate-600">{source.fileName} · Excel workbook · Amazon S3</p>
          {source.availability === 'verified' && <p className="text-sm text-slate-600">Workbook download verified during this server session.</p>}
          {source.availability === 'unavailable' && <p className="text-sm text-slate-600">The last download attempt could not verify the source.</p>}
          {source.legacyLayout && <p className="text-sm text-slate-600">The source uses the legacy PM2.5 worksheet. The pipeline validates its contents.</p>}
          {source.dataThrough && <p className="text-sm text-slate-600">Verified source data through {source.dataThrough} (checked {source.checkedOn}).</p>}
          {source.mayBePartial && <p className="text-sm text-amber-900">This dataset may cover part of the year. Replacing published data requires a coverage review.</p>}
          {analytics.data?.dataYears?.includes(year) && <p className="text-sm text-slate-700">Published PM2.5 observations are available for this year.</p>}
          <button className="flex items-center gap-2 rounded-lg bg-teal-800 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-900 disabled:opacity-50"
            type="submit" disabled={busy || blocked}>
            {busy && <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden="true" />}
            {busy ? 'Import in progress…' : 'Import Dataset'}
          </button>
          {busy && <p role="status" className="text-sm text-slate-600">Waiting for the server to confirm the import.</p>}
          {feedback && <p role="alert" className="text-sm text-red-800">{feedback.message}</p>}
          {feedback?.status === 'UNKNOWN_UPLOAD_OUTCOME' && (
            <button type="button" disabled={busy || blocked} onClick={event => start(event, true)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50">
              Retry this attempt
            </button>
          )}
        </form>
      )}
    </section>
  );
}
