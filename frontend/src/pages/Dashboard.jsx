import { RefreshCw } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import KPIGrid from '../components/dashboard/KPIGrid.jsx';
import { DataState, Panel, SelectControl } from '../components/dashboard/Panel.jsx';
import { annualMetrics, dashboardVariable, mapStationsForScope, stationMetrics } from '../components/dashboard/dashboardData.js';
import { useAnalytics } from '../hooks/useAnalytics.js';
import { acknowledgeAnalyticsRefresh, analyticsKey, pendingAnalyticsRefresh } from '../services/pipelineApi.js';

const dateTime = new Intl.DateTimeFormat('th-TH-u-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' });
const coverageDate = new Intl.DateTimeFormat('th-TH-u-ca-gregory', { dateStyle: 'medium', timeZone: 'UTC' });
const chosen = (selection, options, fallback) => options.includes(selection) ? selection : fallback;
const AnalyticsChart = lazy(() => import('../components/dashboard/AnalyticsCharts.jsx'));
const StationMap = lazy(() => import('../components/dashboard/StationMap.jsx'));
const noStations = [];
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
  const [station, setStation] = useState('');
  const toggleStation = useCallback(id => { if (id) setStation(current => current === id ? '' : id); }, []);
  const [scatterChoice, setScatterChoice] = useState();
  const [kpiYear, setKpiYear] = useState('');
  const [weatherYear, setWeatherYear] = useState('');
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
  const variables = (metadata.data?.variables ?? []).filter(dashboardVariable);
  const monthlyYear = chosen(monthlyChoice, years, dataYears?.at(-1)?.toString() ?? years.at(-1));
  const stationYear = chosen(stationChoice, years, stationYears?.at(-1)?.toString() ?? years.at(-1));
  const mapYear = kpiYear || 'all';
  const reuseStations = mapYear === stationYear;
  const scopeStations = useAnalytics('stations', revision, 'year', mapYear, !metadataLoading && !reuseStations);
  const scatterVariable = chosen(scatterChoice, variables.map(({ id }) => id), variables[0]?.id);
  const monthly = useAnalytics('monthly', revision, 'year', monthlyYear, !metadataLoading);
  const stations = useAnalytics('stations', revision, 'year', stationYear, !metadataLoading);
  const mapState = reuseStations ? stations : scopeStations;
  const stationRows = mapState.data?.items ?? noStations;
  const mapRows = useMemo(() => mapStationsForScope(stationRows), [stationRows]);
  const selectedStation = mapRows.some(row => row.stationId === station) ? station : '';
  const scatter = useAnalytics('scatter', revision, 'variable', scatterVariable, !metadataLoading);
  const kpiSources = selectedStation ? [summary, mapState] : [summary, weather, mapState];
  const kpiError = kpiSources.find(source => source.status === 'error' || source.status === 'empty');
  const kpiState = !kpiYear && !station ? summary : kpiError ?? (
    kpiSources.every(source => source.status === 'success')
      ? (new Set(kpiSources.map(source => source.metadata?.generatedAt)).size === 1
          ? { status: 'success', data: { metrics: selectedStation
              ? stationMetrics(stationRows.filter(row => row.stationId === selectedStation),
                  summary.data.metrics.totalRecords === summary.data.validRecords.pm25)
              : kpiYear ? annualMetrics(summary.data, weather.data.items, stationRows, Number(kpiYear)) : summary.data.metrics } }
          : { status: 'error', message: 'Analytics publication changed. Refresh to load matching data.',
              retry: () => setRevision(current => current + 1) })
      : { status: 'loading' }
  );

  const busy = [metadata, summary, yearly, weather, correlation, monthly, stations, scatter]
    .some(state => state.status === 'loading' || state.status === 'idle');
  const refreshing = revision > 0 && busy;
  const generatedAt = metadata.metadata?.generatedAt ?? summary.metadata?.generatedAt;
  const period = summary.data?.period;
  const variableOptions = variables.map(({ id, label, unit }) => ({ value: id, label: `${label} (${unit})` }));
  const scopeOptions = [{ value: '', label: 'All years' }, ...yearOptions(years, dataYears)];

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
    <div className="dashboard-page">
      <header className="dashboard-hero flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 lang="th" className="dashboard-title">PM2.5 กับสภาพอากาศ กรุงเทพฯ และปริมณฑล</h1>
          <div lang="th" className="dashboard-subtitle">
            <p>ข้อมูลรายวัน · {period?.startDate && period.endDate
              ? coverageDate.formatRange(new Date(period.startDate), new Date(period.endDate)) : 'ไม่มีข้อมูลช่วงวันที่'}
              {Number.isFinite(summary.data?.metrics?.totalStations) && ` · ${summary.data.metrics.totalStations} สถานีวัดฝุ่น`}
            </p>
            {years.length > 0 && (
              <p>ปีที่เผยแพร่ข้อมูล · {years.join(', ')}
                {emptyYears.length > 0 && <span> · ปีที่ไม่มีข้อมูลฝุ่น {emptyYears.join(', ')}</span>}
              </p>
            )}
            <p>อัปเดตล่าสุด · {generatedAt ? <time dateTime={generatedAt}>{dateTime.format(new Date(generatedAt))}</time> : 'ไม่มีข้อมูล'}</p>
          </div>
        </div>
        <button type="button" disabled={busy} onClick={() => setRevision(current => current + 1)}
          className="dashboard-action relative z-10 border border-white/40 bg-white/15 hover:bg-white/25 disabled:opacity-65">
          <RefreshCw aria-hidden="true" size={15} />
          {refreshing ? 'กำลังรีเฟรช…' : 'รีเฟรชข้อมูล'}
        </button>
      </header>
      {(metadata.status === 'error' || metadata.status === 'empty') && (
        <div className="mb-4 rounded-lg border border-slate-200 bg-white px-4">
          <DataState state={metadata} />
        </div>
      )}
      <div className="mb-3 flex flex-wrap justify-end gap-3">
        <SelectControl label="KPI year" value={kpiYear} options={scopeOptions} onChange={setKpiYear} emphasized />
        <SelectControl label="สถานี" value={selectedStation} onChange={setStation} emphasized options={[
          { value: '', label: 'ทุกสถานี' },
          ...mapRows.map(({ stationId }) => stationId).sort().map(stationId => ({ value: stationId, label: stationId })),
        ]} />
      </div>
      <KPIGrid state={kpiState} totalRecords={kpiYear || selectedStation ? summary.data?.metrics.totalRecords : undefined} />
      <div className="dashboard-chart-grid">
        <Panel title={<span lang="th">แผนที่สถานีวัดฝุ่น กทม. และปริมณฑล</span>} className="dashboard-wide dashboard-map-card">
          <p lang="th" className="dashboard-chart-description">
            ตัวเลขในวงกลม = PM2.5 เฉลี่ย ({kpiYear ? 'ทั้งปี' : 'ทุกปีที่มีข้อมูล'}) · คลิกเพื่อกรองสถานี คลิกซ้ำเพื่อยกเลิก
          </p>
          <Suspense fallback={<p role="status">Loading map…</p>}>
            <StationMap stations={mapRows} status={mapState.status}
              selected={selectedStation} onSelect={toggleStation}
              scope={`เขตกรุงเทพมหานครและปริมณฑล · ${kpiYear ? `ขอบเขตสถานีประจำปี ${kpiYear}` : 'ขอบเขตสถานีทุกปี'}`} />
          </Suspense>
        </Panel>
        <Panel title="Yearly PM2.5 Trend" className="dashboard-wide">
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
          <DataState state={stations}>{data => (
            <Chart type="StationChart" {...data} selected={selectedStation} onSelect={toggleStation} />
          )}</DataState>
          {stations.data?.items.some(row => Number.isFinite(row.pm25)) && (
            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Select a ranked station">
              {stations.data.items.filter(row => Number.isFinite(row.pm25)).map(row =>
                <button key={row.stationId} type="button" aria-pressed={selectedStation === row.stationId}
                  onClick={() => toggleStation(row.stationId)}
                  className={`rounded-full px-2 py-1 text-xs ${selectedStation === row.stationId ? 'dashboard-active' : 'bg-slate-100'}`}>
                  {row.stationId}
                </button>
              )}
            </div>
          )}
        </Panel>
        <Panel title="PM2.5 vs Weather Trends" className="dashboard-wide" controls={
          <SelectControl label="Weather trend year" value={weatherYear} options={scopeOptions} onChange={setWeatherYear} />
        }>
          <DataState state={weather}>{data => (
            <Chart type="WeatherTrend" data={{ ...data, variables: data.variables.filter(dashboardVariable) }}
              year={weatherYear ? Number(weatherYear) : undefined} hidden={hiddenWeather} onToggle={toggleWeather} />
          )}</DataState>
        </Panel>
        <Panel title="Scatter Plot" controls={
          <SelectControl label="Scatter variable" value={scatterVariable} options={variableOptions} onChange={setScatterChoice} />
        }>
          <DataState state={scatter}>{data => <Chart type="WeatherScatter" data={data} station={selectedStation} />}</DataState>
        </Panel>
        <Panel title="Weather Correlation">
          <DataState state={correlation}>{data => <Chart type="CorrelationChart" items={data.items.filter(dashboardVariable)} />}</DataState>
        </Panel>
      </div>
    </div>
  );
}
