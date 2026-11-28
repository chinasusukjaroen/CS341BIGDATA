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

export default function KPIGrid({ state, totalRecords }) {
  return (
    <section aria-label="Overall analytics metrics">
      <DataState state={state}>{({ metrics }) => (
        <dl className="dashboard-kpis">
          {items.map(([key, label, unit]) => (
            <div key={key} className="dashboard-kpi">
              <dt>{label}</dt>
              <dd className="dashboard-kpi-value">
                {metrics[key] === null ? <span className="text-base">Unavailable</span> : formatter.format(metrics[key])}
              </dd>
              {metrics[key] !== null && unit && <dd>{unit}</dd>}
              {metrics[`${key}AnnualMean`] && <dd lang="th">เฉลี่ยจากค่าเฉลี่ยรายปี แต่ละปีมีน้ำหนักเท่ากัน</dd>}
              {key === 'totalRecords' && Number.isFinite(totalRecords) && (
                <dd lang="th">จากทั้งหมด {formatter.format(totalRecords)} แถว</dd>
              )}
            </div>
          ))}
        </dl>
      )}</DataState>
    </section>
  );
}
