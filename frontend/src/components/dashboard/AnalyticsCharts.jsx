import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ReferenceLine,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts';
import { EmptyChart } from './Panel.jsx';

const pm25Color = '#0f766e';
const weatherColors = ['#9a3412', '#1d4ed8', '#7e22ce', '#475569', '#a21caf'];
const formatNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const formatCorrelation = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });
const formatMonth = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });
const numberWithUnit = (value, unit) => `${formatNumber.format(value)} ${unit}`;
const tickStyle = { fontSize: 12, fill: '#475569' };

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
      <p className="mb-2 text-sm text-slate-600">Average PM2.5 ({unit})</p>
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={timeline(items, year)} margin={{ right: 15 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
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

export function StationChart({ items, unit }) {
  const available = items.filter(row => Number.isFinite(row.pm25));
  if (!available.length) return <EmptyChart />;
  return (
    <>
      <p className="mb-2 text-sm text-slate-600">Average PM2.5 ({unit}) by station ID</p>
      <div className="max-h-80 overflow-y-auto" tabIndex={0} aria-label="Scrollable station chart">
        <ResponsiveContainer width="100%" height={Math.max(190, available.length * 30 + 36)}>
          <BarChart data={available} layout="vertical" margin={{ right: 15 }}>
            <CartesianGrid stroke="#e2e8f0" horizontal={false} />
            <XAxis type="number" tick={tickStyle} />
            <YAxis type="category" dataKey="stationId" width={94} tick={tickStyle} interval={0}
              tickFormatter={value => value.length > 12 ? `${value.slice(0, 11)}…` : value} />
            <Tooltip formatter={value => [numberWithUnit(value, unit), 'Average PM2.5']} />
            <Bar dataKey="pm25" fill={pm25Color} maxBarSize={18} radius={[0, 3, 3, 0]} isAnimationActive={false} />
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
      {series.map(({ id, label: name, unit }) => (
        <p key={id}>{name} · {Number.isFinite(original[id]) ? numberWithUnit(original[id], unit) : 'Unavailable'}</p>
      ))}
    </div>
  );
}

export function WeatherTrend({ data, hidden, onToggle }) {
  const { items, variables, pm25Unit } = data;
  if (!items.length) return <EmptyChart />;
  const series = [
    { id: 'pm25', label: 'PM2.5', unit: pm25Unit, color: pm25Color },
    ...variables.map((variable, index) => ({ ...variable, color: weatherColors[index] }))
      .filter(variable => !hidden.includes(variable.id)),
  ].filter(({ id }) => items.some(row => Number.isFinite(row[id])));
  const calendar = timeline(items);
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
        {variables.map(({ id, label, unit }) => (
          <label key={id} className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="accent-teal-700" checked={!hidden.includes(id)} onChange={() => onToggle(id)} />
            {label} ({unit})
          </label>
        ))}
      </fieldset>
      <p className="mb-2 text-sm text-slate-600">Normalized monthly values (0–1). The tooltip shows original values and units.</p>
      {series.length ? (
        <ResponsiveContainer width="100%" height={320}>
          <LineChart data={displayed} margin={{ right: 15 }}>
            <CartesianGrid stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="label" tick={tickStyle} minTickGap={12} interval="preserveStartEnd" />
            <YAxis domain={[0, 1]} width={42} tick={tickStyle} />
            <Tooltip content={<TrendTooltip series={series} />} />
            <Legend wrapperStyle={{ fontSize: 13 }} />
            {series.map(({ id, label, color, unit }) => (
              <Line key={id} dataKey={`normalized_${id}`} name={`${label} (${unit})`}
                stroke={color} strokeWidth={2} dot={{ r: 2 }} connectNulls={false} isAnimationActive={false} />
            ))}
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
        <ResponsiveContainer width="100%" height={Math.max(180, available.length * 37 + 40)}>
          <BarChart data={available} layout="vertical" margin={{ right: 18 }}>
            <CartesianGrid stroke="#e2e8f0" horizontal={false} />
            <XAxis domain={[-1, 1]} type="number" tick={tickStyle} />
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
            <Bar dataKey="correlation" maxBarSize={20} isAnimationActive={false}>
              {available.map(row => <Cell key={row.id} fill={row.correlation < 0 ? '#b45309' : pm25Color} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      ) : <EmptyChart>No Pearson coefficients are available.</EmptyChart>}
      {undefinedRows.map(row => (
        <p key={row.id} className="mt-1 text-sm text-slate-600">{row.label} · undefined ({formatNumber.format(row.sampleSize)} valid pairs)</p>
      ))}
      <p lang="th" className="mt-3 text-sm leading-relaxed text-slate-600">
        ค่าบวกหมายถึงตัวแปรสภาพอากาศกับ PM2.5 มีแนวโน้มเปลี่ยนไปในทิศทางเดียวกัน
        ค่าลบหมายถึงทั้งสองมีแนวโน้มเปลี่ยนไปในทิศทางตรงข้ามกัน
        ค่าที่ใกล้ศูนย์หมายถึงความสัมพันธ์เชิงเส้นไม่ชัดเจน
        ความสัมพันธ์นี้เพียงอย่างเดียวใช้สรุปเหตุและผลไม่ได้
      </p>
    </>
  );
}

export function WeatherScatter({ data }) {
  const { variable, items, pm25Unit, totalPairCount, publishedPairCount, correlation, isSourceSampled, trendLine } = data;
  return (
    <>
      <p className="text-sm text-slate-600">{variable.label} ({variable.unit}) vs PM2.5 ({pm25Unit})</p>
      {items.length ? (
        <ResponsiveContainer width="100%" height={280}>
          <ScatterChart margin={{ top: 12, right: 18 }}>
            <CartesianGrid stroke="#e2e8f0" />
            <XAxis type="number" dataKey="value" domain={['auto', 'auto']} tick={tickStyle} />
            <YAxis type="number" dataKey="pm25" domain={['auto', 'auto']} width={42} tick={tickStyle} />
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
            <Scatter data={items} fill={pm25Color} fillOpacity={0.55} isAnimationActive={false} />
            {trendLine && <ReferenceLine segment={trendLine} stroke="#334155" strokeDasharray="5 4" ifOverflow="extendDomain" />}
          </ScatterChart>
        </ResponsiveContainer>
      ) : <EmptyChart>No paired observations are available in the published scatter file.</EmptyChart>}
      <p className="mt-2 text-sm text-slate-600">
        {formatNumber.format(items.length)} shown · {formatNumber.format(publishedPairCount)} in published file
        {totalPairCount !== null && ` · ${formatNumber.format(totalPairCount)} total valid pairs`}
        {isSourceSampled && ' · Publisher sampled'}
      </p>
      <p className="mt-1 text-sm text-slate-600">Pearson r · {correlation === null ? 'Unavailable' : formatCorrelation.format(correlation)}</p>
      {trendLine && <p className="mt-1 text-sm text-slate-600">Dashed line · linear fit across all valid pairs</p>}
    </>
  );
}

const charts = { PM25Trend, StationChart, WeatherTrend, CorrelationChart, WeatherScatter };

export default function AnalyticsChart({ type, ...props }) {
  const Chart = charts[type];
  return <Chart {...props} />;
}
