import { Activity } from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkHealth } from '../services/api.js';

const states = {
  checking: { text: 'Checking connection…', color: 'text-slate-700' },
  connected: { text: 'Connected', color: 'text-teal-800' },
  unavailable: { text: 'Backend unavailable', color: 'text-red-700' },
};

export default function Dashboard() {
  const [status, setStatus] = useState('checking');

  useEffect(() => {
    const controller = new AbortController();

    async function loadStatus() {
      try {
        const healthy = await checkHealth(controller.signal);
        if (!controller.signal.aborted) setStatus(healthy ? 'connected' : 'unavailable');
      } catch {
        if (!controller.signal.aborted) setStatus('unavailable');
      }
    }

    loadStatus();
    return () => controller.abort();
  }, []);

  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">PM2.5 &amp; Weather Analytics</h1>
      <section aria-labelledby="connection-title" className="mt-8 flex max-w-lg items-start gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <span className="rounded-lg bg-teal-50 p-2.5 text-teal-800">
          <Activity size={22} aria-hidden="true" />
        </span>
        <div>
          <h2 id="connection-title" className="text-lg font-semibold">Backend Connection Status</h2>
          <p role="status" className={`mt-1 font-medium ${states[status].color}`}>{states[status].text}</p>
        </div>
      </section>
    </>
  );
}
