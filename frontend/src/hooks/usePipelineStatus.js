import { useEffect, useState } from 'react';
import { fetchPipeline, noteAnalyticsReady } from '../services/pipelineApi.js';

const confirmed = new Set(['completed', 'duplicate_skipped', 'quarantined', 'failed', 'timed_out', 'aborted', 'published_analytics_failed']);
const interval = 3000;

export function usePipelineStatus(selection) {
  const [state, setState] = useState({});
  const [paused, setPaused] = useState(false);
  const [generation, setGeneration] = useState(0);
  const key = selection ? `${selection.kind}:${selection.id}` : null;
  const kind = selection?.kind;
  const id = selection?.id;
  const objectKey = selection?.objectKey;

  useEffect(() => {
    if (!key || paused) return;
    const controller = new AbortController();
    const discoveryStarted = Date.now();
    let timer;
    let inFlight = false;
    let ended = false;
    let terminalChecks = 0;
    let failures = 0;

    function schedule(ms) {
      if (!ended && !controller.signal.aborted) timer = setTimeout(poll, ms);
    }

    async function poll() {
      if (inFlight || ended || controller.signal.aborted) return;
      if (document.hidden) { schedule(12000); return; }
      inFlight = true;
      setState(previous => ({ ...(previous.key === key ? previous : { key }), loading: true }));
      try {
        const data = await fetchPipeline({ kind, id, objectKey }, controller.signal);
        if (controller.signal.aborted) return;
        failures = 0;
        if (data.displayStatus === 'awaiting_execution' && Date.now() - discoveryStarted >= 120000) {
          data.displayStatus = 'execution_not_resolved';
        }
        if (data.terminal) terminalChecks++;
        ended = (confirmed.has(data.displayStatus) && data.terminal && !data.historyPartial)
          || data.displayStatus === 'execution_not_resolved' || terminalChecks >= 3;
        noteAnalyticsReady(data);
        setState({ key, data, stopped: ended, loading: false });
        schedule(interval);
      } catch (error) {
        if (controller.signal.aborted) return;
        failures++;
        const status = error.response?.status;
        const reason = error.response?.data?.message;
        ended = [400, 404].includes(status) || ['MONITORING_CONFIGURATION', 'MONITORING_ACCESS', 'MONITORING_WORKFLOW_TYPE']
          .includes(error.response?.data?.code);
        setState(previous => ({
          ...(previous.key === key ? previous : { key }),
          error: reason || 'Unable to retrieve pipeline status. The pipeline may still be running.',
          loading: false, stopped: ended,
        }));
        schedule(Math.min(30000, interval * 2 ** Math.min(failures, 4)));
      } finally {
        inFlight = false;
      }
    }

    function visible() {
      if (!document.hidden && !inFlight && !ended) {
        clearTimeout(timer);
        poll();
      }
    }

    poll();
    document.addEventListener('visibilitychange', visible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [key, kind, id, objectKey, paused, generation]);

  return {
    ...(state.key === key ? state : {}),
    paused,
    refresh: () => { setPaused(false); setGeneration(value => value + 1); },
    pause: () => setPaused(true),
  };
}
