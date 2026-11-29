import { env } from '../config/env.js';
import { ApiError } from '../middlewares/errorHandler.js';
import { analysisKey, readAnalysisJson } from './s3.service.js';

const variables = [
  { id: 'temperature_2m_mean', label: 'Temperature', unit: '°C' },
  { id: 'relative_humidity_2m_mean', label: 'Humidity', unit: '%' },
  { id: 'precipitation_sum', label: 'Precipitation', unit: 'mm/day' },
  { id: 'precipitation_hours', label: 'Rain Duration', unit: 'hours/day' },
  { id: 'wind_speed_10m_max', label: 'Daily Maximum Wind Speed', unit: 'km/h' },
];
const pm25Unit = 'µg/m³';
const chartPointLimit = 1000;
const refreshInterval = 5000;
const manifestPath = '_SUCCESS.json';
const stationsPath = year => `yearly/year=${year}/station_summary.json`;

const cache = new Map();
const pending = new Map();
let lastRefresh = -Infinity;

async function load(key, loader, refresh = false) {
  const now = performance.now();
  for (const [entry, item] of cache) {
    if (item.expires <= now) cache.delete(entry);
  }
  if (pending.has(key)) return pending.get(key);
  if (!refresh && cache.has(key)) return cache.get(key).value;
  const request = Promise.resolve().then(loader).then(value => {
    if (env.analyticsCacheTtl > 0) {
      cache.set(key, { value, expires: performance.now() + env.analyticsCacheTtl });
    }
    return value;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

function requireData(condition) {
  if (!condition) throw new ApiError(502, 'Published analytics do not match the expected data format.');
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const yearNumber = value => Number.isInteger(value) && value >= 2000 && value <= 2099;
const monthNumber = value => Number.isInteger(value) && value >= 1 && value <= 12;
const count = value => Number.isSafeInteger(value) && value >= 0;
const number = value => value === null || Number.isFinite(value);
const stationId = value => typeof value === 'string' && value.trim().length > 0;
function isoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function generatedAt(value) {
  if (value == null) return null;
  requireData(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)));
  return value;
}

async function getManifest(refresh = false) {
  const now = performance.now();
  const force = refresh && now - lastRefresh >= refreshInterval;
  if (force) lastRefresh = now;
  return load(manifestPath, async () => {
    const file = await readAnalysisJson(manifestPath);
    requireData(file?.status === 'SUCCESS' && file.schema_version === '1.0'
      && Array.isArray(file.available_years) && file.available_years.every(yearNumber)
      && Array.isArray(file.json_keys) && file.json_keys.every(key => typeof key === 'string'));
    return {
      generatedAt: generatedAt(file.generated_at),
      years: [...new Set(file.available_years)].sort((a, b) => a - b),
      keys: new Set(file.json_keys),
    };
  }, force);
}

async function readPublished(manifest, path, adapt) {
  if (!manifest.keys.has(analysisKey(path))) {
    throw new ApiError(404, 'The requested analytics have not been published.');
  }
  const read = async () => {
    const file = await readAnalysisJson(path);
    requireData(file?.metadata?.schema_version === '1.0');
    if (generatedAt(file.metadata.generated_at) !== manifest.generatedAt) {
      throw new ApiError(409, 'Analytics are being updated. Retry after publishing finishes.');
    }
    return adapt(file);
  };
  // A missing generation timestamp cannot distinguish two publications.
  if (!manifest.generatedAt) return read();
  return load(`${manifest.generatedAt}|${path}`, read);
}

const result = (manifest, data) => ({ data, metadata: { generatedAt: manifest.generatedAt } });

function rows(file, validate, identity) {
  requireData(Array.isArray(file.data));
  const seen = new Set();
  for (const row of file.data) {
    requireData(record(row) && validate(row));
    const key = identity(row);
    requireData(!seen.has(key));
    seen.add(key);
  }
  return file.data;
}

function monthlyRows(file, years, weather = false) {
  requireData(file.granularity === 'monthly');
  return rows(file, row => years.includes(row.year) && monthNumber(row.month) && number(row.avg_pm25)
    && (weather
      ? record(row.sample_size) && count(row.sample_size.pm25)
        && variables.every(({ id }) => number(row[`avg_${id}`]) && count(row.sample_size[id]))
      : count(row.sample_size)), row => `${row.year}-${row.month}`)
    .map(row => ({
      year: row.year,
      month: row.month,
      pm25: row.avg_pm25,
      sampleSize: row.sample_size,
      ...(weather ? Object.fromEntries(variables.map(({ id }) => [id, row[`avg_${id}`]])) : {}),
    }))
    .sort((a, b) => a.year - b.year || a.month - b.month);
}

function selectedYear(manifest, year) {
  if (!manifest.years.includes(year)) {
    throw new ApiError(404, 'There are no published analytics for the selected year.');
  }
  return year;
}

function stationRows(manifest, year) {
  return readPublished(manifest, stationsPath(year), file => {
    requireData(file.year === year && file.unit === 'ug/m3');
    return rows(file, row => stationId(row.station_id) && number(row.avg_pm25)
      && number(row.max_pm25) && count(row.sample_size), row => row.station_id)
      .map(row => ({
        stationId: row.station_id,
        pm25: row.avg_pm25,
        maxPm25: row.max_pm25,
        sampleSize: row.sample_size,
        ...(Number.isFinite(row.lat) && Math.abs(row.lat) <= 90
          && Number.isFinite(row.lon) && Math.abs(row.lon) <= 180 ? { lat: row.lat, lon: row.lon } : {}),
        ...(count(row.total_records) ? { totalRecords: row.total_records } : {}),
        ...(number(row.avg_temperature) ? { avgTemperature: row.avg_temperature } : {}),
        ...(count(row.valid_temperature) ? { validTemperature: row.valid_temperature } : {}),
        ...(number(row.avg_humidity) ? { avgHumidity: row.avg_humidity } : {}),
        ...(count(row.valid_humidity) ? { validHumidity: row.valid_humidity } : {}),
      }))
      .sort((a, b) => (b.pm25 ?? -Infinity) - (a.pm25 ?? -Infinity) || a.stationId.localeCompare(b.stationId));
  });
}

function correlations(manifest) {
  return readPublished(manifest, 'overall/correlation.json', file => {
    requireData(file.method === 'pearson' && file.granularity === 'station_daily');
    return rows(file, row => stationId(row.variable) && number(row.correlation)
      && (row.correlation === null || Math.abs(row.correlation) <= 1) && count(row.sample_size), row => row.variable)
      .filter(row => variables.some(variable => variable.id === row.variable))
      .map(row => ({
        ...variables.find(variable => variable.id === row.variable),
        correlation: row.sample_size >= 2 ? row.correlation : null,
        sampleSize: row.sample_size,
      }));
  });
}

function yearlyRows(manifest) {
  return readPublished(manifest, 'overall/yearly_trend.json', file => {
    requireData(file.unit === 'ug/m3');
    return monthlyRows(file, manifest.years);
  });
}

async function observationYears(manifest) {
  try {
    const rows = await yearlyRows(manifest);
    return [...new Set(rows.filter(row => Number.isFinite(row.pm25)).map(row => row.year))];
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

export async function getSummary() {
  const manifest = await getManifest();
  const data = await readPublished(manifest, 'overall/kpi.json', ({ period, metrics, valid_records }) => {
    requireData(record(period) && record(metrics) && record(valid_records)
      && (period.start_date === null || isoDate(period.start_date))
      && (period.end_date === null || isoDate(period.end_date))
      && (!period.start_date || !period.end_date || period.start_date <= period.end_date)
      && [metrics.avg_pm25, metrics.max_pm25, metrics.avg_temperature, metrics.avg_humidity].every(number)
      && [metrics.total_stations, metrics.total_records, valid_records.pm25, valid_records.temperature,
        valid_records.humidity].every(count));
    return {
      period: { startDate: period.start_date, endDate: period.end_date },
      metrics: {
        avgPm25: metrics.avg_pm25, maxPm25: metrics.max_pm25, avgTemperature: metrics.avg_temperature,
        totalStations: metrics.total_stations, avgHumidity: metrics.avg_humidity, totalRecords: metrics.total_records,
      },
      validRecords: { pm25: valid_records.pm25, temperature: valid_records.temperature, humidity: valid_records.humidity },
    };
  });
  return result(manifest, data);
}

export async function getYearlyTrend() {
  const manifest = await getManifest();
  const items = await yearlyRows(manifest);
  return result(manifest, { unit: pm25Unit, items });
}

export async function getMonthlyTrend(year) {
  const manifest = await getManifest();
  const selected = selectedYear(manifest, year ?? (await observationYears(manifest))?.at(-1) ?? manifest.years.at(-1));
  const items = await readPublished(manifest, `yearly/year=${selected}/monthly_trend.json`, file => {
    requireData(file.year === selected && file.unit === 'ug/m3');
    return rows(file, row => monthNumber(row.month) && number(row.avg_pm25) && count(row.sample_size), row => row.month)
      .map(row => ({ year: selected, month: row.month, pm25: row.avg_pm25, sampleSize: row.sample_size }))
      .sort((a, b) => a.month - b.month);
  });
  return result(manifest, { year: selected, unit: pm25Unit, items });
}

export async function getStationAnalytics(year) {
  const manifest = await getManifest();
  if (year === 'all') {
    const items = await Promise.all(manifest.years.map(async year =>
      (await stationRows(manifest, year)).map(row => ({ ...row, year }))));
    return result(manifest, { year, unit: pm25Unit, items: items.flat() });
  }
  if (year === undefined) {
    for (const candidate of manifest.years.toReversed()) {
      try {
        const items = await stationRows(manifest, candidate);
        if (items.some(row => Number.isFinite(row.pm25))) {
          return result(manifest, { year: candidate, unit: pm25Unit, items });
        }
      } catch (error) {
        if (!(error instanceof ApiError) || error.statusCode !== 404) throw error;
      }
    }
  }
  const selected = selectedYear(manifest, year ?? manifest.years.at(-1));
  return result(manifest, { year: selected, unit: pm25Unit, items: await stationRows(manifest, selected) });
}

export async function getWeatherTrend() {
  const manifest = await getManifest();
  const items = await readPublished(manifest, 'overall/weather_trend.json', file => monthlyRows(file, manifest.years, true));
  return result(manifest, { pm25Unit, variables, items });
}

export async function getWeatherCorrelation() {
  const manifest = await getManifest();
  return result(manifest, { method: 'pearson', grain: 'station-day', items: await correlations(manifest) });
}

function fitLine(pairs, variable) {
  if (pairs.length < 3) return null;
  const meanX = pairs.reduce((sum, row) => sum + row[variable], 0) / pairs.length;
  const meanY = pairs.reduce((sum, row) => sum + row.pm25, 0) / pairs.length;
  let min = Infinity;
  let max = -Infinity;
  let variance = 0;
  let covariance = 0;
  for (const row of pairs) {
    const x = row[variable];
    min = Math.min(min, x);
    max = Math.max(max, x);
    variance += (x - meanX) ** 2;
    covariance += (x - meanX) * (row.pm25 - meanY);
  }
  if (variance === 0) return null;
  const slope = covariance / variance;
  const line = [min, max].map(x => ({ x, y: meanY + slope * (x - meanX) }));
  return line.every(point => Number.isFinite(point.y)) ? line : null;
}

export async function getScatterData(id = variables[0].id) {
  const variable = variables.find(item => item.id === id);
  if (!variable) throw new ApiError(400, 'Select a supported weather variable.');
  const manifest = await getManifest();
  const [scatter, stats] = await Promise.all([
    readPublished(manifest, 'overall/scatter_data.json', file => {
      requireData(file.granularity === 'station_daily' && Array.isArray(file.variables)
        && count(file.total_eligible_records) && count(file.returned_records)
        && typeof file.is_sampled === 'boolean');
      const included = variables.filter(({ id }) => file.variables.includes(id));
      const items = rows(file, row => stationId(row.station_id) && isoDate(row.date)
        && manifest.years.includes(Number(row.date.slice(0, 4))) && Number.isFinite(row.pm25)
        && included.every(({ id }) => number(row[id])), row => JSON.stringify([row.station_id, row.date]));
      requireData(items.length === file.returned_records
        && file.total_eligible_records >= items.length
        && file.is_sampled === (file.total_eligible_records > items.length));
      // Only carry station-day fields used by the scatter API into the cache.
      return { items, included: included.map(({ id }) => id), isSampled: file.is_sampled };
    }),
    correlations(manifest).catch(error => {
      if (error instanceof ApiError) return [];
      throw error;
    }),
  ]);
  if (!scatter.included.includes(id)) throw new ApiError(404, 'Scatter observations for this variable have not been published.');
  const paired = scatter.items.filter(row => Number.isFinite(row[id]));
  const stat = stats.find(item => item.id === id);
  const comparable = stat && (scatter.isSampled ? stat.sampleSize >= paired.length : stat.sampleSize === paired.length);
  const displayed = Math.min(chartPointLimit, paired.length);
  const items = Array.from({ length: displayed }, (_, i) => {
    const row = paired[Math.floor(i * paired.length / displayed)];
    return { stationId: row.station_id, date: row.date, pm25: row.pm25, value: row[id] };
  });
  return result(manifest, {
    variable, pm25Unit, items,
    publishedPairCount: paired.length,
    totalPairCount: comparable ? stat.sampleSize : (scatter.isSampled ? null : paired.length),
    correlation: comparable ? stat.correlation : null,
    isSourceSampled: scatter.isSampled,
    trendLine: scatter.isSampled ? null : fitLine(paired, id),
  });
}

export async function getMetadata(refresh) {
  const manifest = await getManifest(refresh);
  const dataYears = observationYears(manifest);
  const stations = new Set();
  const stationYears = [];
  let stationsComplete = true;
  for (let i = 0; i < manifest.years.length; i += 4) {
    const years = manifest.years.slice(i, i + 4);
    const outcomes = await Promise.allSettled(years.map(year => stationRows(manifest, year)));
    outcomes.forEach((outcome, index) => {
      if (outcome.status === 'rejected') {
        stationsComplete = false;
        return;
      }
      outcome.value.forEach(row => stations.add(row.stationId));
      if (outcome.value.some(row => Number.isFinite(row.pm25))) stationYears.push(years[index]);
    });
  }
  return result(manifest, {
    years: manifest.years, dataYears: await dataYears, stationYears,
    stations: [...stations].sort(), stationsComplete, variables, pm25Unit,
  });
}
