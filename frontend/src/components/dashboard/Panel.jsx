import { useId } from 'react';

export function Panel({ title, controls, className = '', children }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className={`dashboard-surface dashboard-chart-card ${className}`}>
      <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
        <h2 id={heading} className="dashboard-chart-title">{title}</h2>
        {controls}
      </div>
      {children}
    </section>
  );
}

export function DataState({ state, children }) {
  if (state.status === 'success') return children(state.data);
  if (state.status === 'idle' || state.status === 'loading') {
    return <div role="status" className="space-y-2 py-5 text-sm text-slate-600">
      <p>Loading analytics…</p>
      <div aria-hidden="true" className="h-12 rounded-lg bg-slate-100" />
    </div>;
  }
  return (
    <div className="py-5">
      <p role={state.status === 'error' ? 'alert' : 'status'} className="text-sm text-slate-700">{state.message}</p>
      <button type="button" onClick={state.retry} className="mt-2 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-semibold hover:bg-slate-50">Retry</button>
    </div>
  );
}

export function SelectControl({ label, value, onChange, options, emphasized = false }) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
      <span>{label}</span>
      <select
        value={value ?? ''}
        onChange={event => onChange(event.target.value)}
        disabled={!options.length}
        className={`dashboard-select disabled:text-slate-500 ${emphasized ? 'dashboard-select-emphasized' : ''}`}
      >
        {!options.length && <option value="">Unavailable</option>}
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

export function EmptyChart({ children = 'No observations were published for this view.' }) {
  return <p role="status" className="py-7 text-sm text-slate-600">{children}</p>;
}
