import { ApiError } from '../middlewares/errorHandler.js';

const years = [
  { year: 2026, mayBePartial: true, dataThrough: '2026-06-30' },
  { year: 2025, dataThrough: '2025-12-31' },
  { year: 2024, dataThrough: '2024-12-31' },
  { year: 2023, legacyLayout: true, dataThrough: '2023-12-31' },
  { year: 2022, legacyLayout: true, dataThrough: '2022-12-31' },
  { year: 2021, legacyLayout: true, dataThrough: '2021-12-31' },
];

export function getDatasetSource(year) {
  const configured = years.find(source => source.year === year);
  if (!configured) {
    throw new ApiError(400, 'Select a supported dataset year.');
  }
  return {
    year,
    sourceName: 'Air4Thai',
    sourceUrl: `https://air4thai.net/daily_download/PM2.5/${year}.xlsx`,
    fileName: `${year}.xlsx`,
    mayBePartial: !!configured.mayBePartial,
    legacyLayout: !!configured.legacyLayout,
    ...(configured.dataThrough ? { dataThrough: configured.dataThrough, checkedOn: '2026-11-28' } : {}),
  };
}

export function getDatasetSources() {
  return years.map(({ year }) => getDatasetSource(year));
}
