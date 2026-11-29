import { Link, Route, Routes } from 'react-router-dom';
import AppLayout from './layouts/AppLayout.jsx';
import Dashboard from './pages/Dashboard.jsx';
import DataManagement from './pages/DataManagement.jsx';

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="data-management" element={<DataManagement />} />
        <Route path="*" element={
          <>
            <h1 className="text-3xl font-bold">Page not found</h1>
            <Link className="mt-4 inline-block text-teal-800 underline" to="/">Go to Dashboard</Link>
          </>
        } />
      </Route>
    </Routes>
  );
}
