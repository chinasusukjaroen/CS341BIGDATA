import { Workflow } from 'lucide-react';
import { useRef, useState } from 'react';
import AutomatedImport from '../components/upload/AutomatedImport.jsx';
import DatasetUpload from '../components/upload/DatasetUpload.jsx';
import IngestionResult from '../components/upload/IngestionResult.jsx';

const tabs = [['automated', 'Automated Import'], ['manual', 'Manual Upload']];

export default function DataManagement() {
  const [mode, setMode] = useState('automated');
  const [operation, setOperation] = useState(null);
  const [results, setResults] = useState({});
  const active = useRef(null);
  const tabButtons = useRef({});

  function begin(next) {
    if (active.current) return false;
    active.current = next;
    setOperation(next);
    return true;
  }

  function finish() {
    active.current = null;
    setOperation(null);
  }

  const saveResult = key => result => setResults(current => ({ ...current, [key]: result }));

  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Data Management</h1>
      <p className="mt-3 text-slate-600">Import and manage PM2.5 datasets.</p>
      <div className="mt-7 max-w-4xl space-y-4">
        <div role="tablist" aria-label="Ingestion method" className="flex flex-wrap gap-2">
          {tabs.map(([key, label]) => (
            <button key={key} ref={element => { tabButtons.current[key] = element; }} type="button" id={`tab-${key}`}
              role="tab" aria-controls={`panel-${key}`} aria-selected={mode === key} tabIndex={mode === key ? 0 : -1}
              onClick={() => setMode(key)} onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === 'Home' ? 'automated' : event.key === 'End' ? 'manual' : key === 'manual' ? 'automated' : 'manual';
                setMode(next);
                tabButtons.current[next]?.focus();
              }}
              className={`rounded-lg px-4 py-2 text-sm font-semibold ${mode === key ? 'bg-teal-800 text-white' : 'border border-slate-300 bg-white text-slate-800'}`}>
              {label}
            </button>
          ))}
        </div>
        {operation && operation !== mode && <p role="status" className="text-sm text-slate-700">An ingestion is in progress in the other tab.</p>}
        <div role="tabpanel" id="panel-automated" aria-labelledby="tab-automated" hidden={mode !== 'automated'}>
          <AutomatedImport blocked={operation === 'manual'} begin={() => begin('automated')} finish={finish} onResult={saveResult('automated')} />
        </div>
        <div role="tabpanel" id="panel-manual" aria-labelledby="tab-manual" hidden={mode !== 'manual'}>
          <DatasetUpload blocked={operation === 'automated'} begin={() => begin('manual')} finish={finish} onResult={saveResult('manual')} />
        </div>
        <IngestionResult result={results[mode]} />
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="pipeline-title">
          <div className="flex items-center gap-2">
            <Workflow size={21} className="text-teal-800" aria-hidden="true" />
            <h2 id="pipeline-title" className="text-lg font-semibold">Pipeline Execution</h2>
          </div>
          <p className="mt-2 text-sm text-slate-600">Execution monitoring will be available in the next phase.</p>
        </section>
      </div>
    </>
  );
}
