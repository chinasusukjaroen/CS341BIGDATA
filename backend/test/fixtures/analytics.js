// Synthetic schema fixture for automated tests only. The app never imports it.
export const fixtureVariables = [
  'temperature_2m_mean', 'relative_humidity_2m_mean', 'precipitation_sum',
  'precipitation_hours', 'wind_speed_10m_max',
];

export function fixture(generatedAt = '2026-01-05T08:00:00+00:00', avg = 22) {
  const prefix = 'test-analytics/';
  const years = [2024, 2025, 2026];
  const metadata = { schema_version: '1.0', generated_at: generatedAt, available_years: years };
  const map = new Map();
  const set = (path, output) => map.set(prefix + path, { metadata, ...output });
  const january = (year, avg_pm25) => ({ year, month: 1, avg_pm25, sample_size: 2 });
  const months = [january(2025, 30), january(2024, 20)];
  const valueMap = (prefix, get) => Object.fromEntries(fixtureVariables.map((id, i) => [prefix + id, get(i)]));
  const stations = (id, avg_pm25) => ({ station_id: id, avg_pm25, max_pm25: avg_pm25 + 5, sample_size: 2 });
  set('overall/kpi.json', {
    period: { start_date: '2024-01-01', end_date: '2025-01-03' },
    metrics: { avg_pm25: avg, max_pm25: 34, avg_temperature: 25, total_stations: 2, avg_humidity: null, total_records: 3 },
    valid_records: { pm25: 3, temperature: 3, humidity: 0 },
  });
  set('overall/yearly_trend.json', { granularity: 'monthly', unit: 'ug/m3', data: months });
  for (const year of years) {
    set(`yearly/year=${year}/monthly_trend.json`, {
      year, unit: 'ug/m3', data: [
        { month: 2, avg_pm25: null, sample_size: 0 },
        { month: 1, avg_pm25: { 2024: 20, 2025: 30, 2026: null }[year], sample_size: year === 2026 ? 0 : 2 },
      ],
    });
    set(`yearly/year=${year}/station_summary.json`, {
      year, unit: 'ug/m3', data: {
        2024: [stations('B', 10), { ...stations('A', 25), lat: 13.75, lon: 100.5, avg_temperature: 28, avg_humidity: 71 }],
        2025: [{ ...stations('B', 35), lat: null, lon: null }],
        2026: [],
      }[year],
    });
  }
  set('overall/weather_trend.json', { granularity: 'monthly', data: months.map(row => ({
    ...row,
    ...valueMap('avg_', i => i === 1 ? null : row.avg_pm25 * 0.5 + i),
    sample_size: { pm25: 2, ...valueMap('', i => i === 1 ? 0 : 2) },
  })) });
  set('overall/correlation.json', { method: 'pearson', granularity: 'station_daily', data: fixtureVariables.map((variable, i) => ({
    variable, correlation: i === 1 ? null : i === 2 ? -1 : 1, sample_size: i === 1 ? 0 : 3,
  })) });
  set('overall/scatter_data.json', {
    granularity: 'station_daily', variables: fixtureVariables, total_eligible_records: 3,
    returned_records: 3, is_sampled: false,
    data: [0, 1, 2].map(i => ({
      station_id: i === 0 ? 'A' : 'B', date: i === 0 ? '2024-01-01' : `2025-01-0${i}`, pm25: 10 + i * 10,
      ...valueMap('', column => column === 1 ? null : column === 2 ? 3 - i : 24 + i + column),
    })),
  });
  map.set(prefix + '_SUCCESS.json', { ...metadata, status: 'SUCCESS', json_keys: [...map.keys()] });
  return map;
}

export function fixtureBody(data) {
  const json = typeof data === 'string' ? data : JSON.stringify(data);
  return { ContentLength: Buffer.byteLength(json), Body: { transformToString: async () => json, destroy() {} } };
}
