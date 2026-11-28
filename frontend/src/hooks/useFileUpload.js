import { useEffect, useRef, useState } from 'react';
import { fetchUploadConfig, requestUploadUrl, sendFile } from '../services/upload.service.js';

const labels = {
  idle: '',
  file_selected: 'File selected',
  validating: 'Checking file details…',
  requesting_url: 'Requesting upload URL…',
  uploading: 'Uploading to S3…',
  upload_success: 'Upload successful',
  upload_failed: 'Upload failed',
  cancelled: 'Upload cancelled. S3 may already have received the file.',
};

function validate(file, config) {
  if (!file) return 'Select an Excel file.';
  if (!file.name.toLowerCase().endsWith(config.extension)) return 'Choose an Excel .xlsx file.';
  if (!config.acceptedContentTypes.includes(file.type)) return 'The file type does not match an Excel .xlsx file.';
  if (file.size <= 0) return 'The file is empty.';
  if (file.size > config.maxFileSizeBytes) return `Choose a file no larger than ${config.maxFileSizeBytes / 1048576} MiB.`;
  return '';
}

function errorMessage(error, sending) {
  if (!sending) {
    const message = error.response?.data?.message;
    return typeof message === 'string' ? message : 'Could not request an upload URL. Try again.';
  }
  switch (error.response?.status) {
    case 412:
      return 'An object already exists for this upload attempt. Check S3 for the earlier response before starting a new upload.';
    case 409:
      return 'S3 detected a concurrent write. Retry this attempt to use the same object key.';
    case 403:
      return 'S3 refused the upload. The URL or AWS session may have expired, or write permission may be missing. Retry to request a fresh URL.';
    default:
      return 'S3 did not confirm the upload. Check your connection and S3 CORS. A retry uses the same object key to avoid writing a duplicate.';
  }
}

export function useFileUpload({ begin, finish, onResult }) {
  const [config, setConfig] = useState(null);
  const [configAttempt, setConfigAttempt] = useState(0);
  const [configError, setConfigError] = useState('');
  const [file, setFile] = useState(null);
  const [year, setYear] = useState('');
  const [phase, setPhase] = useState('idle');
  const [validationError, setValidationError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const active = useRef(null);
  const attemptId = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchUploadConfig(controller.signal).then(data => {
      if (!controller.signal.aborted) setConfig(data);
    }).catch(() => {
      if (!controller.signal.aborted) setConfigError('Could not load upload settings.');
    });
    return () => controller.abort();
  }, [configAttempt]);

  useEffect(() => () => active.current?.abort(), []);

  function choose(files) {
    if (active.current || !config) return;
    attemptId.current = null;
    setResult(null);
    onResult(null);
    setProgress(null);
    setUploadError('');
    const candidate = files?.length === 1 ? files[0] : null;
    const error = files?.length > 1 ? 'Select one file at a time.' : candidate ? validate(candidate, config) : '';
    const selected = error ? null : candidate;
    const years = selected ? [...new Set(selected.name.slice(0, -5).match(/(?<!\d)20\d{2}(?!\d)/g))] : [];
    setValidationError(error);
    setFile(selected);
    setYear(years.length === 1 ? years[0] : '');
    setPhase(selected ? 'file_selected' : 'idle');
  }

  function changeYear(value) {
    if (active.current) return;
    attemptId.current = null;
    setYear(value);
    setValidationError('');
    setUploadError('');
    setProgress(null);
    setResult(null);
    onResult(null);
    setPhase('file_selected');
  }

  async function start() {
    if (!config || active.current) return;
    setPhase('validating');
    const validation = validate(file, config) || (!/^20\d{2}$/.test(year) ? 'Enter a four-digit year from 2000 to 2099.' : '')
      || (!globalThis.crypto?.subtle ? 'Open the application on localhost or HTTPS to compute the file checksum.' : '');
    setValidationError(validation);
    if (validation) {
      setPhase('file_selected');
      return;
    }
    if (!begin()) {
      setPhase('file_selected');
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    if (result || !attemptId.current) attemptId.current = globalThis.crypto.randomUUID();
    let sending = false;
    setProgress(null);
    setUploadError('');
    setResult(null);
    onResult(null);
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      controller.signal.throwIfAborted();
      setPhase('requesting_url');
      const request = await requestUploadUrl(file, year, sha256, attemptId.current, controller.signal);
      controller.signal.throwIfAborted();
      sending = true;
      setPhase('uploading');
      await sendFile(request, file, controller.signal, event => {
        if (!controller.signal.aborted && active.current === controller) {
          setProgress(Math.min(100, Math.floor(event.loaded * 100 / file.size)));
        }
      });
      if (controller.signal.aborted) return;
      const completed = {
        ingestionId: request.uploadId, batchId: request.batchId, objectKey: request.objectKey,
        year: Number(year), ingestionMethod: 'manual', sourceName: 'User-provided file (unverified source)',
        fileName: file.name, fileSize: file.size, sha256, ingestedAt: new Date().toISOString(),
        ingestionStatus: 'stored', pipelineStatus: 'awaiting_execution',
      };
      setResult(completed);
      onResult(completed);
      setPhase('upload_success');
    } catch (error) {
      if (controller.signal.aborted) return;
      setUploadError(errorMessage(error, sending));
      setPhase('upload_failed');
    } finally {
      if (active.current === controller) active.current = null;
      finish();
    }
  }

  function cancel() {
    if (!active.current) return;
    active.current.abort();
    setPhase('cancelled');
  }

  return {
    config, configError, file, year, phase, validationError, uploadError, progress, result,
    phaseLabel: phase === 'uploading' && progress === 100 ? 'Waiting for S3 response…' : labels[phase],
    busy: ['validating', 'requesting_url', 'uploading'].includes(phase),
    start, cancel, choose, changeYear,
    reloadConfig: () => { setConfigError(''); setConfigAttempt(attempt => attempt + 1); },
  };
}
