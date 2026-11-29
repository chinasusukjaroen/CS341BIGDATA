import { useEffect, useReducer, useState } from 'react';
import { getAnalytics } from '../services/analytics.service.js';

export function useAnalytics(endpoint, revision, parameter, value, enabled = true) {
  const [attempt, retry] = useReducer(attempt => attempt + 1, 0);
  const [state, setState] = useState();
  const key = JSON.stringify([endpoint, revision, parameter, value, attempt]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const params = value === undefined ? undefined : { [parameter]: value };
    getAnalytics(endpoint, params, controller.signal).then(payload => {
      if (!controller.signal.aborted) setState({ key, status: 'success', data: payload.data, metadata: payload.metadata });
    }).catch(error => {
      if (controller.signal.aborted) return;
      const message = error.response?.data?.message || 'Could not load analytics. Try again.';
      const status = error.response?.status === 404 ? 'empty' : 'error';
      setState({ key, status, message });
    });
    return () => controller.abort();
  }, [endpoint, key, parameter, value, enabled]);

  return { ...(enabled && state?.key === key ? state : { status: enabled ? 'loading' : 'idle' }), retry };
}
