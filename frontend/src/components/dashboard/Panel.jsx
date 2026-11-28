import { useId } from 'react';

export function Panel({ title, controls, className = '', children }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className={`min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <h2 id={heading} className="text-lg font-semibold tracking-tight">{title}</h2>
        {controls}
      </div>
      {children}
    </section>
  );
}

export function DataState({ state, children }) {
  if (state.status === 'success') return children(state.data);
  if (state.status === 'idle' || state.status === 'loading') {
    return <p role="status" className="py-7 text-sm text-slate-600">Loading analytics…</p>;
  }
  return (
    <div className="py-5">
      <p role={state.status === 'error' ? 'alert' : 'status'} className="text-sm text-slate-700">{state.message}</p>
      <button type="button" onClick={state.retry} className="mt-2 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-semibold hover:bg-slate-50">Retry</button>
    </div>
  );
}

export function SelectControl({ label, value, onChange, options }) {
  return (
    <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-700">
      <span>{label}</span>
      <select
        value={value ?? ''}
        onChange={event => onChange(event.target.value)}
        disabled={!options.length}
        className="max-w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-slate-900 disabled:text-slate-500"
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
