import { FileSpreadsheet, UploadCloud } from 'lucide-react';
import { useRef, useState } from 'react';
import { useFileUpload } from '../../hooks/useFileUpload.js';

const card = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6';
const button = 'rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50';
const secondary = `${button} border border-slate-300 bg-white text-slate-800 hover:bg-slate-100`;
const primary = `${button} bg-teal-800 text-white hover:bg-teal-900`;
const formatSize = (bytes) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MiB` : `${(bytes / 1024).toFixed(1)} KiB`;

export default function DatasetUpload({ blocked, begin, finish, onResult }) {
  const upload = useFileUpload({ begin, finish, onResult });
  const input = useRef(null);
  const [dragging, setDragging] = useState(false);
  const { config, configError, file, year, phase, validationError, uploadError, result, progress, busy } = upload;
  const locked = !config || busy;

  function drop(event) {
    event.preventDefault();
    setDragging(false);
    if (!locked) upload.choose(event.dataTransfer.files);
  }

  return (
    <div className="space-y-4">
      <section className={card} aria-labelledby="upload-title">
        <h2 id="upload-title" className="text-lg font-semibold">Upload Dataset</h2>
        <div
          onDragOver={event => { event.preventDefault(); if (!locked) setDragging(true); }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
          onDrop={drop}
          className={`mt-4 flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-7 text-center ${dragging ? 'border-teal-700 bg-teal-100' : 'border-slate-300 bg-slate-50'}`}
        >
          <UploadCloud size={28} className="text-teal-800" aria-hidden="true" />
          <p className="font-medium">Drag and drop an Excel file here</p>
          <input ref={input} type="file" accept=".xlsx" aria-label="Choose Excel file" hidden onChange={event => {
            upload.choose(event.target.files);
            event.target.value = '';
          }} />
          <button type="button" className={secondary} disabled={locked} onClick={() => input.current?.click()}>Browse Files</button>
          {config && <p className="text-sm text-slate-600">Excel .xlsx · One file · Up to {config.maxFileSizeBytes / 1048576} MiB</p>}
          {!config && !configError && <p role="status" className="text-sm text-slate-600">Loading upload settings…</p>}
        </div>
        {configError && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-red-800">{configError}</p>
            <button type="button" className={secondary} onClick={upload.reloadConfig}>Retry settings</button>
          </div>
        )}
        {validationError && <p role="alert" className="mt-3 text-sm text-red-800">{validationError}</p>}
      </section>

      {file && (
        <section className={card} aria-labelledby="selected-title">
          <h2 id="selected-title" className="text-lg font-semibold">Selected File</h2>
          <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <FileSpreadsheet size={20} className="mt-0.5 shrink-0 text-teal-800" aria-hidden="true" />
              <div className="min-w-0">
                <p className="wrap-anywhere font-medium">{file.name}</p>
                <p className="text-sm text-slate-600">Excel workbook (.xlsx) · {formatSize(file.size)}</p>
              </div>
            </div>
            <button type="button" className={secondary} disabled={busy} onClick={() => upload.choose([])}>Remove</button>
          </div>
          <form className="mt-4 flex flex-wrap items-end justify-between gap-4" onSubmit={event => { event.preventDefault(); upload.start(); }}>
            <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
              Dataset year
              <input inputMode="numeric" maxLength={4} value={year} placeholder="YYYY" disabled={busy || !!result}
                onChange={event => upload.changeYear(event.target.value)}
                className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2" />
            </label>
            <div className="flex flex-wrap gap-2">
              {busy && <button type="button" className={secondary} onClick={upload.cancel}>Cancel Upload</button>}
              <button type="submit" className={primary} disabled={busy || blocked || !year}>
                {result ? 'Upload Again' : ['upload_failed', 'cancelled'].includes(phase) ? 'Retry Upload' : 'Upload File'}
              </button>
            </div>
          </form>
          <p className="mt-3 text-sm text-slate-600">Use a complete dataset for the selected year. The pipeline replaces that year when it publishes successfully.</p>
        </section>
      )}

      {(busy || ['upload_failed', 'cancelled'].includes(phase)) && (
        <section className={card} aria-labelledby="progress-title">
          <h2 id="progress-title" className="text-lg font-semibold">Upload Progress</h2>
          {phase === 'uploading' && (
            <div className="mt-3 flex items-center gap-3 text-sm">
              <progress aria-label="Upload progress" max={100} value={progress ?? undefined} className="h-3 w-full accent-teal-700" />
              {progress !== null && <span className="tabular-nums">{progress}%</span>}
            </div>
          )}
          <p role="status" className="mt-3 text-sm text-slate-700">{upload.phaseLabel}</p>
          {uploadError && <p role="alert" className="mt-2 text-sm text-red-800">{uploadError}</p>}
        </section>
      )}

    </div>
  );
}
