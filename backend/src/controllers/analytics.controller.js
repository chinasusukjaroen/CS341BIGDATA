import * as analytics from '../services/analytics.service.js';
import { ApiError } from '../middlewares/errorHandler.js';

const query = {
  stationYear(value) {
    return value === 'all' ? value : query.year(value);
  },
  year(value) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^20\d{2}$/.test(value)) {
      throw new ApiError(400, 'Year must be a single four-digit year between 2000 and 2099.');
    }
    return Number(value);
  },
  variable(value) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^[a-z0-9_]{1,64}$/.test(value)) {
      throw new ApiError(400, 'Select a supported weather variable.');
    }
    return value;
  },
  refresh(value) {
    if (value === undefined) return false;
    if (value !== '1') throw new ApiError(400, 'Refresh must be 1.');
    return true;
  },
};

function endpoint(read, parameter, parse = query[parameter]) {
  return async (req, res) => {
      if (Object.keys(req.query).some(key => key !== parameter)) {
      throw new ApiError(400, 'This analytics endpoint does not accept the supplied query parameter.');
    }
    const value = parameter ? parse(req.query[parameter]) : undefined;
    const payload = await read(value);
    res.set('Cache-Control', 'no-store').json({ status: 'success', ...payload });
  };
}

export const summary = endpoint(analytics.getSummary);
export const yearly = endpoint(analytics.getYearlyTrend);
export const monthly = endpoint(analytics.getMonthlyTrend, 'year');
export const stations = endpoint(analytics.getStationAnalytics, 'year', query.stationYear);
export const weather = endpoint(analytics.getWeatherTrend);
export const correlation = endpoint(analytics.getWeatherCorrelation);
export const scatter = endpoint(analytics.getScatterData, 'variable');
export const metadata = endpoint(analytics.getMetadata, 'refresh');
