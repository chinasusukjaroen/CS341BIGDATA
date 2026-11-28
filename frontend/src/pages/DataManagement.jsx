import { Upload, Workflow } from 'lucide-react';

const sections = [
  { title: 'File Upload', Icon: Upload, description: 'Excel upload via a presigned S3 URL is pending implementation.' },
  { title: 'Pipeline Status', Icon: Workflow, description: 'Step Functions execution status by batch ID is pending implementation.' },
];

export default function DataManagement() {
  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Data Management</h1>
      <div className="mt-8 grid max-w-4xl gap-4 md:grid-cols-2">
        {sections.map(({ title, Icon, description }) => (
          <section key={title} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <Icon size={23} className="text-teal-800" aria-hidden="true" />
            <h2 className="mt-4 text-lg font-semibold">{title}</h2>
            <p className="mt-1 leading-relaxed text-slate-600">{description}</p>
          </section>
        ))}
      </div>
    </>
  );
}
