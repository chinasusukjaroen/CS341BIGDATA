import { DataState } from './Panel.jsx';

const items = [
  ['avgPm25', 'Average PM2.5', 'µg/m³'],
  ['maxPm25', 'Maximum PM2.5', 'µg/m³'],
  ['avgTemperature', 'Average Temperature', '°C'],
  ['totalStations', 'Total Stations'],
  ['avgHumidity', 'Average Humidity', '%'],
  ['totalRecords', 'Total Records'],
];
const formatter = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

export default function KPIGrid({ state }) {
  return (
    <section aria-label="Overall analytics metrics">
      <DataState state={state}>{({ metrics }) => (
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map(([key, label, unit]) => (
            <div key={key} className="rounded-xl border border-slate-200 border-t-teal-700 bg-white p-4 shadow-sm sm:p-5">
              <dt className="text-sm font-semibold text-slate-600">{label}</dt>
              <dd className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
                {metrics[key] === null ? <span className="text-base font-medium text-slate-600">Unavailable</span> : (
                  <>{formatter.format(metrics[key])}{unit && <span className="ml-2 text-sm font-medium text-slate-600">{unit}</span>}</>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}</DataState>
    </section>
  );
}
