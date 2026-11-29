import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ReferenceLine,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts';
import { EmptyChart } from './Panel.jsx';
import { fitDisplayedScatter, pm25Color as concentrationColor } from './dashboardData.js';

const pm25Color = '#4f7cff';
const weatherTrendPm25Color = '#0F172A';
const weatherTrendPm25Key = 'normalized_pm25';
const weatherColors = ['#c2410c', '#047857', '#7e22ce', '#be185d', '#854d0e'];
const formatNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const formatCorrelation = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });
const formatMonth = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });
const numberWithUnit = (value, unit) => `${formatNumber.format(value)} ${unit}`;
const tickStyle = { fontSize: 12, fill: '#6b7a99' };

const indexOfMonth = row => row.year * 12 + row.month - 1;
const monthLabel = (index, showYear) => {
  const date = new Date(Date.UTC(Math.floor(index / 12), index % 12, 1));
  return `${formatMonth.format(date)}${showYear ? ` ${date.getUTCFullYear()}` : ''}`;
};

function timeline(items, year) {
  const indexed = new Map(items.map(row => [indexOfMonth(row), row]));
  const start = year === undefined ? indexOfMonth(items[0]) : year * 12;
  const end = year === undefined ? indexOfMonth(items.at(-1)) : start + 11;
  // Empty calendar positions break lines without adding observations to the dataset.
  return Array.from({ length: end - start + 1 }, (_, index) => {
    const month = start + index;
    return { ...indexed.get(month), label: monthLabel(month, year === undefined) };
  });
}

export function PM25Trend({ items, unit, year }) {
  if (!items.some(row => Number.isFinite(row.pm25))) return <EmptyChart />;
  return (
    <>
      <p className="dashboard-chart-description">Average PM2.5 ({unit}){year !== undefined && ` · ${year}`}</p>
      <ResponsiveContainer width="100%" height={290}>
        <LineChart data={timeline(items, year)} margin={{ right: 15 }}>
          <CartesianGrid stroke="#e8eefb" vertical={false} />
          <XAxis dataKey="label" tick={tickStyle} minTickGap={12} interval="preserveStartEnd" />
          <YAxis width={42} tick={tickStyle} />
          <Tooltip formatter={value => [numberWithUnit(value, unit), 'Average PM2.5']} />
          <Line dataKey="pm25" stroke={pm25Color} strokeWidth={2.5} connectNulls={false}
            dot={{ r: 2, fill: pm25Color }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </>
  );
}

export function StationChart({ items, unit, selected, onSelect }) {
  const available = items.filter(row => Number.isFinite(row.pm25));
  if (!available.length) return <EmptyChart />;
  return (
    <>
      <p className="mb-2 text-sm text-slate-600">Average PM2.5 ({unit}) by station ID</p>
      <div className="max-h-80 overflow-y-auto" tabIndex={0} aria-label="Scrollable station chart">
        <ResponsiveContainer width="100%" height={Math.max(190, available.length * 30 + 36)}>
          <BarChart data={available} layout="vertical" margin={{ right: 15 }}>
            <CartesianGrid stroke="#e8eefb" horizontal={false} />
            <XAxis type="number" tick={tickStyle} />
            <YAxis type="category" dataKey="stationId" width={94} tick={tickStyle} interval={0}
              tickFormatter={value => value.length > 12 ? `${value.slice(0, 11)}…` : value} />
            <Tooltip content={({ active, payload }) => {
              const row = payload?.[0]?.payload;
              return active && row ? <div className="dashboard-surface p-3 text-sm">
                <strong>{row.stationId}</strong>
                <p>Average {numberWithUnit(row.pm25, unit)}</p>
                <p>Maximum {Number.isFinite(row.maxPm25) ? numberWithUnit(row.maxPm25, unit) : 'Unavailable'}</p>
                <p>{formatNumber.format(row.sampleSize)} observations</p>
              </div> : null;
            }} />
            <Bar dataKey="pm25" maxBarSize={18} radius={[0, 5, 5, 0]} isAnimationActive={false} cursor="pointer"
              onClick={row => onSelect(row.payload?.stationId ?? row.stationId)}>
              {available.map(row => <Cell key={row.stationId} fill={concentrationColor(row.pm25)}
                fillOpacity={!selected || selected === row.stationId ? 1 : .35} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

function TrendTooltip({ active, payload, label, series }) {
  const original = payload?.[0]?.payload;
  if (!active || !original) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-white p-3 text-sm shadow">
      <p className="mb-1 font-semibold">{label}</p>
      {series.map(({ id, label: name, unit, color }) => (
        <p key={id}>
          <span style={{ color }} className={id === 'pm25' ? 'font-semibold' : undefined}>{name}</span>
          {' · '}{Number.isFinite(original[id]) ? numberWithUnit(original[id], unit) : 'Unavailable'}
        </p>
      ))}
    </div>
  );
}

export function WeatherTrend({ data, year, hidden, onToggle }) {
  const { variables, pm25Unit } = data;
  const items = year === undefined ? data.items : data.items.filter(row => row.year === year);
  if (!items.length) return <EmptyChart />;
  const series = [
    { id: 'pm25', label: 'PM2.5', unit: pm25Unit, color: weatherTrendPm25Color },
    ...variables.map((variable, index) => ({ ...variable, color: weatherColors[index] }))
      .filter(variable => !hidden.includes(variable.id)),
  ].filter(({ id }) => items.some(row => Number.isFinite(row[id])));
  const calendar = timeline(items, year);
  const displayed = calendar.map(row => ({ ...row }));
  for (const { id } of series) {
    const valid = items.map(row => row[id]).filter(Number.isFinite);
    const min = Math.min(...valid);
    const max = Math.max(...valid);
    displayed.forEach(row => {
      row[`normalized_${id}`] = !Number.isFinite(row[id]) ? null : max === min ? 0.5 : (row[id] - min) / (max - min);
    });
  }
  return (
    <>
      <fieldset className="mb-3 flex flex-wrap gap-x-4 gap-y-2">
        <legend className="mb-2 text-sm font-semibold text-slate-700">Weather variables</legend>
        {variables.map(({ id, label, unit }, index) => {
          const active = !hidden.includes(id);
          return (
            <button key={id} type="button" aria-pressed={active} onClick={() => onToggle(id)}
              className={`dashboard-action cursor-pointer border ${active
                ? 'border-slate-300 bg-slate-100 text-slate-950 hover:bg-teal-100'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
              <span className="size-2.5 rounded-full" aria-hidden="true"
                style={{ backgroundColor: active ? weatherColors[index] : 'transparent', border: `1px solid ${weatherColors[index]}` }} />
              {label} ({unit})
            </button>
          );
        })}
      </fieldset>
      <p className="mb-2 text-sm text-slate-600">Normalized monthly values (0–1). The tooltip shows original values and units.</p>
      {series.length ? (
        <ResponsiveContainer width="100%" height={290}>
          <LineChart data={displayed} margin={{ right: 15 }}>
            <CartesianGrid stroke="#e8eefb" vertical={false} />
            <XAxis dataKey="label" tick={tickStyle} minTickGap={12} interval="preserveStartEnd" />
            <YAxis domain={[0, 1]} width={42} tick={tickStyle} />
            <Tooltip content={<TrendTooltip series={series} />} />
            <Legend wrapperStyle={{ fontSize: 13 }}
              itemSorter={entry => entry.dataKey === weatherTrendPm25Key ? '' : entry.value}
              formatter={(value, entry) => (
                <span style={{ color: entry.color }} className={entry.dataKey === weatherTrendPm25Key ? 'font-bold' : undefined}>
                  {value}
                </span>
              )} />
            {series.toSorted((a, b) => Number(a.id === 'pm25') - Number(b.id === 'pm25')).map(({ id, label, color, unit }) => {
              const isPm25 = id === 'pm25';
              return (
                <Line key={id} dataKey={`normalized_${id}`} name={`${label} (${unit})`}
                  stroke={color} strokeWidth={isPm25 ? 4 : 1.5} strokeOpacity={isPm25 ? 1 : 0.6}
                  dot={isPm25 ? { r: 3 } : false} activeDot={isPm25 ? { r: 6 } : true}
                  connectNulls={false} isAnimationActive={false} />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      ) : <EmptyChart />}
    </>
  );
}

export function CorrelationChart({ items }) {
  const available = items.filter(row => Number.isFinite(row.correlation));
  const undefinedRows = items.filter(row => row.correlation === null);
  return (
    <>
      {available.length ? (
        <ResponsiveContainer width="100%" height={Math.max(290, available.length * 37 + 40)}>
          <BarChart data={available} layout="vertical" margin={{ right: 18 }}>
            <CartesianGrid stroke="#e8eefb" horizontal={false} />
            <XAxis domain={[-1, 1]} type="number" tickCount={11} tick={tickStyle} />
            <YAxis type="category" dataKey="label" tick={tickStyle} width={108} interval={0}
              tickFormatter={label => label === 'Daily Maximum Wind Speed' ? 'Max Wind Speed' : label} />
            <ReferenceLine x={0} stroke="#475569" />
            <Tooltip content={({ active, payload }) => {
              const row = payload?.[0]?.payload;
              return active && row ? (
                <div className="rounded-md border border-slate-200 bg-white p-3 text-sm shadow">
                  <p className="font-semibold">{row.label}</p>
                  <p>Pearson r · {formatCorrelation.format(row.correlation)}</p>
                  <p>Valid pairs · {formatNumber.format(row.sampleSize)}</p>
                </div>
              ) : null;
            }} />
            <Bar dataKey="correlation" maxBarSize={33} radius={8} isAnimationActive={false}>
              {available.map(row => <Cell key={row.id} fill={row.correlation < 0 ? '#38bdf8' : '#f472b6'} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      ) : <EmptyChart>No Pearson coefficients are available.</EmptyChart>}
      {undefinedRows.map(row => (
        <p key={row.id} className="mt-1 text-sm text-slate-600">{row.label} · undefined ({formatNumber.format(row.sampleSize)} valid pairs)</p>
      ))}
      <p lang="th" className="dashboard-insight">
        ค่าบวกหมายถึงตัวแปรสภาพอากาศกับ PM2.5 มีแนวโน้มเปลี่ยนไปในทิศทางเดียวกัน
        ค่าลบหมายถึงทั้งสองมีแนวโน้มเปลี่ยนไปในทิศทางตรงข้ามกัน
        ค่าที่ใกล้ศูนย์หมายถึงความสัมพันธ์เชิงเส้นไม่ชัดเจน
        ความสัมพันธ์นี้เพียงอย่างเดียวใช้สรุปเหตุและผลไม่ได้
      </p>
    </>
  );
}

export function WeatherScatter({ data, station }) {
  const { variable, pm25Unit, totalPairCount, publishedPairCount, correlation, isSourceSampled } = data;
  const items = station ? data.items.filter(row => row.stationId === station) : data.items;
  const trendLine = station ? null : data.trendLine;
  const line = trendLine ?? fitDisplayedScatter(items);
  return (
    <>
      <p className="dashboard-chart-description">
        Each point represents one station-day.{station && ` Showing station ${station}.`}
      </p>
      {items.length ? (
        <ResponsiveContainer width="100%" height={290}>
          <ScatterChart margin={{ top: 12, right: 18, bottom: 12 }}>
            <CartesianGrid stroke="#e8eefb" />
            <XAxis type="number" dataKey="value" domain={['auto', 'auto']} tick={tickStyle} height={44}
              label={{ value: `${variable.label} (${variable.unit})`, position: 'insideBottom', ...tickStyle }} />
            <YAxis type="number" dataKey="pm25" domain={[0, 'auto']} width={58} tick={tickStyle}
              label={{ value: `PM2.5 (${pm25Unit})`, angle: -90, position: 'insideLeft', ...tickStyle }} />
            <Tooltip cursor={{ strokeDasharray: '3 3' }} content={({ active, payload }) => {
              const row = payload?.[0]?.payload;
              return active && row ? (
                <div className="rounded-md border border-slate-200 bg-white p-3 text-sm shadow">
                  <p className="font-semibold">{row.date} · Station {row.stationId}</p>
                  <p>PM2.5 · {numberWithUnit(row.pm25, pm25Unit)}</p>
                  <p>{variable.label} · {numberWithUnit(row.value, variable.unit)}</p>
                </div>
              ) : null;
            }} />
            <Scatter data={items} fill={pm25Color} fillOpacity={0.34} shape={({ cx, cy }) => (
              <circle cx={cx} cy={cy} r={2} fill={pm25Color} fillOpacity={0.34} />
            )} isAnimationActive={false} />
            {line && <ReferenceLine segment={line} stroke="#f43f5e" strokeWidth={2} ifOverflow="extendDomain" />}
          </ScatterChart>
        </ResponsiveContainer>
      ) : <EmptyChart>{station ? 'No displayed observations for this station.' : 'No paired observations are available in the published scatter file.'}</EmptyChart>}
      <p className="mt-2 text-sm text-slate-600">
        {formatNumber.format(items.length)} shown · {formatNumber.format(publishedPairCount)} in published file{station && ' across all stations'}
        {!station && totalPairCount !== null && ` · ${formatNumber.format(totalPairCount)} total valid pairs`}
        {isSourceSampled && ' · Publisher sampled'}
      </p>
      {!station && <p className="mt-1 text-sm text-slate-600">Pearson r · {correlation === null ? 'Unavailable' : formatCorrelation.format(correlation)}</p>}
      {line && <p className="mt-1 text-sm text-slate-600">
        Trend line · linear fit across {trendLine ? 'all valid pairs' : 'the displayed sample'}
      </p>}
    </>
  );
}

const charts = { PM25Trend, StationChart, WeatherTrend, CorrelationChart, WeatherScatter };

export default function AnalyticsChart({ type, ...props }) {
  const Chart = charts[type];
  return <Chart {...props} />;
}
