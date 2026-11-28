import { Database, LayoutDashboard, Wind } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router-dom';

const links = [
  { to: '/', label: 'Dashboard', Icon: LayoutDashboard },
  { to: '/data-management', label: 'Data Management', Icon: Database },
];

export default function AppLayout() {
  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-3 px-5 py-4 sm:px-8">
          <Link to="/" className="flex items-center gap-3 font-bold tracking-tight">
            <span className="rounded-lg bg-teal-950 p-2 text-teal-100">
              <Wind size={21} aria-hidden="true" />
            </span>
            PM2.5 Analytics
          </Link>
          <nav aria-label="Main navigation" className="flex flex-wrap gap-1 sm:ml-auto">
            {links.map(({ to, label, Icon }) => (
              <NavLink key={to} to={to} end className={({ isActive }) =>
                `flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${
                  isActive ? 'bg-teal-50 text-teal-900' : 'text-slate-600 hover:bg-slate-100'
                }`
              }>
                <Icon size={17} aria-hidden="true" />
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
        <Outlet />
      </main>
    </>
  );
}
