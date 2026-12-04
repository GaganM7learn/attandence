import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HostDashboardPage } from './pages/HostDashboardPage';
import { HostLoginPage } from './pages/HostLoginPage';
import { StudentRegisterPage } from './pages/StudentRegisterPage';
import { VerifyPage } from './pages/VerifyPage';

export function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<StudentRegisterPage />} />
          <Route path="/host/login" element={<HostLoginPage />} />
          <Route path="/host/dashboard" element={<HostDashboardPage />} />
          <Route path="/admin" element={<HostDashboardPage />} />
          <Route path="/verify/:token" element={<VerifyPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
