import { RefreshCw } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import KPIGrid from '../components/dashboard/KPIGrid.jsx';
import { DataState, Panel, SelectControl } from '../components/dashboard/Panel.jsx';
import { useAnalytics } from '../hooks/useAnalytics.js';
import { acknowledgeAnalyticsRefresh, analyticsKey, pendingAnalyticsRefresh } from '../services/pipelineApi.js';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const chosen = (selection, options, fallback) => options.includes(selection) ? selection : fallback;
const AnalyticsChart = lazy(() => import('../components/dashboard/AnalyticsCharts.jsx'));
const yearOptions = (years, populatedYears) => years.map(year => ({
  value: year,
  label: populatedYears && !populatedYears.includes(Number(year)) ? `${year} · No data` : year,
}));

function Chart(props) {
  return (
    <Suspense fallback={<p role="status" className="py-7 text-sm text-slate-600">Loading chart…</p>}>
      <AnalyticsChart {...props} />
    </Suspense>
  );
}

export default function Dashboard() {
  const [pendingRefresh, setPendingRefresh] = useState(pendingAnalyticsRefresh);
  const [revision, setRevision] = useState(() => pendingRefresh ? 1 : 0);
  const [monthlyChoice, setMonthlyChoice] = useState();
  const [stationChoice, setStationChoice] = useState();
  const [scatterChoice, setScatterChoice] = useState();
  const [hiddenWeather, setHiddenWeather] = useState([]);

  const metadata = useAnalytics('metadata', revision, 'refresh', revision ? '1' : undefined);
  const metadataLoading = metadata.status === 'loading';
  // Refresh the publisher's manifest before loading the selected views in parallel.
  const enabled = revision === 0 || !metadataLoading;
  const summary = useAnalytics('summary', revision, undefined, undefined, enabled);
  const yearly = useAnalytics('yearly', revision, undefined, undefined, enabled);
  const weather = useAnalytics('weather', revision, undefined, undefined, enabled);
  const correlation = useAnalytics('correlation', revision, undefined, undefined, enabled);
  const years = (metadata.data?.years ?? []).map(String);
  const dataYears = metadata.data?.dataYears;
  const emptyYears = dataYears ? years.filter(year => !dataYears.includes(Number(year))) : [];
  const stationYears = metadata.data?.stationsComplete ? metadata.data.stationYears : null;
  const variables = metadata.data?.variables ?? [];
  const monthlyYear = chosen(monthlyChoice, years, dataYears?.at(-1)?.toString() ?? years.at(-1));
  const stationYear = chosen(stationChoice, years, stationYears?.at(-1)?.toString() ?? years.at(-1));
  const scatterVariable = chosen(scatterChoice, variables.map(({ id }) => id), variables[0]?.id);
  const monthly = useAnalytics('monthly', revision, 'year', monthlyYear, !metadataLoading);
  const stations = useAnalytics('stations', revision, 'year', stationYear, !metadataLoading);
  const scatter = useAnalytics('scatter', revision, 'variable', scatterVariable, !metadataLoading);

  const busy = [metadata, summary, yearly, weather, correlation, monthly, stations, scatter]
    .some(state => state.status === 'loading' || state.status === 'idle');
  const refreshing = revision > 0 && busy;
  const generatedAt = metadata.metadata?.generatedAt ?? summary.metadata?.generatedAt;
  const period = summary.data?.period;
  const variableOptions = variables.map(({ id, label, unit }) => ({ value: id, label: `${label} (${unit})` }));

  useEffect(() => {
    const refreshWhenReady = event => {
      if (event.key !== analyticsKey) return;
      const value = pendingAnalyticsRefresh();
      if (value) {
        setPendingRefresh(value);
        setRevision(current => current + 1);
      }
    };
    window.addEventListener('storage', refreshWhenReady);
    return () => window.removeEventListener('storage', refreshWhenReady);
  }, []);

  useEffect(() => {
    if (metadata.status === 'success' && pendingRefresh) acknowledgeAnalyticsRefresh(pendingRefresh);
  }, [metadata.status, pendingRefresh]);

  function toggleWeather(id) {
    setHiddenWeather(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  }

  return (
    <>
      <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">PM2.5 &amp; Weather Analytics</h1>
          <div className="mt-3 space-y-1 text-sm text-slate-600">
            <p>Data coverage · {period?.startDate && period.endDate ? `${period.startDate} to ${period.endDate}` : 'Unavailable'}</p>
            {years.length > 0 && (
              <p>Published years · {years.join(', ')}
                {emptyYears.length > 0 && <span> · No PM2.5 observations for {emptyYears.join(', ')}</span>}
              </p>
            )}
            <p>Last updated · {generatedAt ? <time dateTime={generatedAt}>{dateTime.format(new Date(generatedAt))}</time> : 'Unavailable'}</p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => setRevision(current => current + 1)}
          className="flex items-center gap-2 rounded-lg bg-teal-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-900 disabled:opacity-65"
        >
          <RefreshCw aria-hidden="true" size={17} />
          {refreshing ? 'Refreshing…' : 'Refresh Data'}
        </button>
      </div>
      {(metadata.status === 'error' || metadata.status === 'empty') && (
        <div className="mb-4 rounded-lg border border-slate-200 bg-white px-4">
          <DataState state={metadata} />
        </div>
      )}
      <KPIGrid state={summary} />
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Panel title="Yearly PM2.5 Trend" className="lg:col-span-2">
          <DataState state={yearly}>{data => <Chart type="PM25Trend" {...data} />}</DataState>
        </Panel>
        <Panel title="Monthly PM2.5 Trend" controls={
          <SelectControl label="Monthly year" value={monthlyYear} options={yearOptions(years, dataYears)} onChange={setMonthlyChoice} />
        }>
          <DataState state={monthly}>{data => <Chart type="PM25Trend" {...data} />}</DataState>
        </Panel>
        <Panel title="PM2.5 by Station" controls={
          <SelectControl label="Station year" value={stationYear} options={yearOptions(years, stationYears)} onChange={setStationChoice} />
        }>
          <DataState state={stations}>{data => <Chart type="StationChart" {...data} />}</DataState>
        </Panel>
        <Panel title="PM2.5 vs Weather Trends" className="lg:col-span-2">
          <DataState state={weather}>{data => <Chart type="WeatherTrend" data={data} hidden={hiddenWeather} onToggle={toggleWeather} />}</DataState>
        </Panel>
        <Panel title="Weather Correlation">
          <DataState state={correlation}>{data => <Chart type="CorrelationChart" {...data} />}</DataState>
        </Panel>
        <Panel title="Scatter Plot" controls={
          <SelectControl label="Scatter variable" value={scatterVariable} options={variableOptions} onChange={setScatterChoice} />
        }>
          <DataState state={scatter}>{data => <Chart type="WeatherScatter" data={data} />}</DataState>
        </Panel>
      </div>
    </>
  );
}
