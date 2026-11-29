export const dashboardVariable = ({ id }) => id !== 'wind_direction_10m_dominant';
export const pm25Color = value => value <= 15 ? '#38bdf8' : value <= 25 ? '#34d399'
  : value <= 37.5 ? '#fbbf24' : value <= 75 ? '#fb923c' : '#f87171';

export const hasStationMarker = row => Number.isFinite(row.lat) && Number.isFinite(row.lon)
  && Math.abs(row.lat) <= 90 && Math.abs(row.lon) <= 180 && Number.isFinite(row.pm25);

function stationMean(rows, field, countField) {
  if (rows.some(row => !Number.isFinite(row[countField]) || (row[countField] > 0 && !Number.isFinite(row[field])))) return null;
  const count = rows.reduce((sum, row) => sum + row[countField], 0);
  return count ? rows.reduce((sum, row) => sum + (row[field] ?? 0) * row[countField], 0) / count : null;
}

export function stationMetrics(rows, allRowsHavePm25) {
  const maxima = rows.map(row => row.maxPm25).filter(Number.isFinite);
  const temperature = stationWeatherMean(rows, 'avgTemperature', 'validTemperature');
  const humidity = stationWeatherMean(rows, 'avgHumidity', 'validHumidity');
  return {
    avgPm25: stationMean(rows, 'pm25', 'sampleSize'),
    maxPm25: maxima.length ? Math.max(...maxima) : null,
    avgTemperature: temperature.value,
    avgHumidity: humidity.value,
    ...(temperature.annualMean && { avgTemperatureAnnualMean: true }),
    ...(humidity.annualMean && { avgHumidityAnnualMean: true }),
    totalStations: rows.length ? 1 : 0,
    totalRecords: rows.every(row => Number.isFinite(row.totalRecords) || allRowsHavePm25)
      ? rows.reduce((sum, row) => sum + (row.totalRecords ?? row.sampleSize), 0) : null,
  };
}

function stationWeatherMean(rows, field, countField) {
  if (rows.some(row => row[field] === undefined)) return { value: null };
  const available = rows.filter(row => Number.isFinite(row[field]));
  if (available.length <= 1) return { value: available[0]?.[field] ?? null };
  if (available.every(row => row[countField] > 0)) return { value: stationMean(available, field, countField) };
  return { value: available.reduce((sum, row) => sum + row[field], 0) / available.length, annualMean: true };
}

export function mapStationsForScope(rows) {
  const byStation = new Map();
  for (const row of rows) {
    if (!byStation.has(row.stationId)) byStation.set(row.stationId, []);
    byStation.get(row.stationId).push(row);
  }
  return Array.from(byStation, ([stationId, stationRows]) => {
    const position = stationRows.findLast(row => Number.isFinite(row.lat) && Number.isFinite(row.lon));
    return { stationId, lat: position?.lat, lon: position?.lon, pm25: stationMean(stationRows, 'pm25', 'sampleSize') };
  });
}

export function annualMetrics(summary, weather, stations, year) {
  const months = weather.filter(row => row.year === year);
  const weighted = field => {
    const values = months.filter(row => Number.isFinite(row[field]) && row.sampleSize[field] > 0);
    const count = values.reduce((sum, row) => sum + row.sampleSize[field], 0);
    return count ? values.reduce((sum, row) => sum + row[field] * row.sampleSize[field], 0) / count : null;
  };
  const maxValues = stations.map(row => row.maxPm25).filter(Number.isFinite);
  // Published monthly counts and station lists include only rows with PM2.5.
  const includesEveryRow = summary.metrics.totalRecords === summary.validRecords.pm25
    && weather.reduce((sum, row) => sum + row.sampleSize.pm25, 0) === summary.metrics.totalRecords;
  return {
    avgPm25: weighted('pm25'),
    maxPm25: maxValues.length ? Math.max(...maxValues) : null,
    avgTemperature: weighted('temperature_2m_mean'),
    avgHumidity: weighted('relative_humidity_2m_mean'),
    totalStations: includesEveryRow ? stations.length : null,
    totalRecords: includesEveryRow ? months.reduce((sum, row) => sum + row.sampleSize.pm25, 0) : null,
  };
}

export function fitDisplayedScatter(items) {
  if (items.length < 2) return null;
  const meanX = items.reduce((sum, row) => sum + row.value, 0) / items.length;
  const meanY = items.reduce((sum, row) => sum + row.pm25, 0) / items.length;
  let min = Infinity;
  let max = -Infinity;
  let variance = 0;
  let covariance = 0;
  for (const { value, pm25 } of items) {
    min = Math.min(min, value);
    max = Math.max(max, value);
    variance += (value - meanX) ** 2;
    covariance += (value - meanX) * (pm25 - meanY);
  }
  if (min === max) return null;
  const slope = covariance / variance;
  return [min, max].map(x => ({ x, y: meanY + slope * (x - meanX) }));
}
