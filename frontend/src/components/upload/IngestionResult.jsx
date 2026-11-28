export default function IngestionResult({ result }) {
  if (!result) return null;
  const message = result.ingestionMethod === 'automated'
    ? 'Dataset imported successfully. Waiting for the data pipeline to start.'
    : 'File uploaded successfully. Waiting for the data pipeline to start.';
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="result-title">
      <h2 id="result-title" className="text-lg font-semibold">Ingestion Result</h2>
      <p role="status" className="mt-3 font-medium text-teal-900">{message}</p>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        {[
          ['Dataset year', result.year],
          ['Filename', result.fileName],
          ['Ingestion method', result.ingestionMethod === 'automated' ? 'Automated Import' : 'Manual Upload'],
          ['Ingestion status', 'Stored'],
          ['Source', result.sourceName],
          ['Source URL', result.sourceUrl],
          ['File size', `${new Intl.NumberFormat().format(result.fileSize)} bytes`],
          ['Ingestion ID', result.ingestionId],
          ['Batch ID', result.batchId],
          ['Ingested at', result.ingestedAt && new Date(result.ingestedAt).toLocaleString()],
          ['S3 object key', result.objectKey],
          ['SHA-256', result.sha256],
        ].filter(([, value]) => value != null).map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="font-medium text-slate-700">{label}</dt>
            <dd className="wrap-anywhere text-slate-600">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
