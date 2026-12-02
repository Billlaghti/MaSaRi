import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { I18nProvider } from './context/I18nContext';
import { ToastProvider } from './components/ui/ToastProvider';
import { DialogProvider } from './components/ui/DialogProvider';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { ProtectedRoute } from './components/common/ProtectedRoute';
import { getTicketSession } from './utils/ticketSession';

import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { EnterCodePage } from './pages/EnterCodePage';
import { CustomerDashboardPage } from './pages/CustomerDashboardPage';
import { JoinQueuePage } from './pages/JoinQueuePage';
import { TicketStatusPage } from './pages/TicketStatusPage';
import { DashboardPage } from './pages/DashboardPage';
import { BranchesPage } from './pages/BranchesPage';
import { QueuesPage } from './pages/QueuesPage';
import { LiveQueuePage } from './pages/LiveQueuePage';
import { CreateTicketPage } from './pages/CreateTicketPage';
import { TicketHistoryPage } from './pages/TicketHistoryPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { PublicDisplayPage } from './pages/PublicDisplayPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';

const HomeRedirect: React.FC = () => {
  const { firebaseUser, profile, loading, needsOnboarding } = useAuth();

  if (loading) {
    return (
      <div className="login-screen">
        <div className="login-card glass-card">
          <div className="skeleton-row">
            <div className="skeleton skeleton--pill" />
            <div className="skeleton skeleton--line" />
          </div>
        </div>
      </div>
    );
  }

  if (firebaseUser && profile) {
    return (
      <Navigate
        to={profile.role === 'admin' ? '/dashboard' : '/customer-dashboard'}
        replace
      />
    );
  }

  if (firebaseUser && needsOnboarding) {
    return <Navigate to="/register" replace />;
  }

  const tempSession = getTicketSession();
  if (tempSession?.ticketId && tempSession?.businessId) {
    return (
      <Navigate
        to={`/ticket-status?ticket=${encodeURIComponent(tempSession.ticketId)}&biz=${encodeURIComponent(
          tempSession.businessId
        )}${tempSession.code ? `&code=${encodeURIComponent(tempSession.code)}` : ''}`}
        replace
      />
    );
  }

  return <Navigate to="/landing" replace />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <I18nProvider>
          <ToastProvider>
            <DialogProvider>
              <AuthProvider>
                <BrowserRouter>
                  <Routes>
                    <Route path="/" element={<HomeRedirect />} />
                    <Route path="/landing" element={<LandingPage />} />
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/register" element={<RegisterPage />} />
                    <Route path="/enter-code" element={<EnterCodePage />} />
                    <Route path="/join" element={<JoinQueuePage />} />
                    <Route path="/ticket-status" element={<TicketStatusPage />} />
                    <Route path="/display" element={<PublicDisplayPage />} />
                    <Route
                      path="/verify-email"
                      element={
                        <ProtectedRoute>
                          <VerifyEmailPage />
                        </ProtectedRoute>
                      }
                    />

                    <Route
                      path="/customer-dashboard"
                      element={
                        <ProtectedRoute requiredRole="customer">
                          <CustomerDashboardPage />
                        </ProtectedRoute>
                      }
                    />

                    <Route
                      path="/dashboard"
                      element={
                        <ProtectedRoute requiredRole="admin">
                          <DashboardPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/branches"
                      element={
                        <ProtectedRoute requiredRole="admin">
                          <BranchesPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/queues"
                      element={
                        <ProtectedRoute requiredRole="admin">
                          <QueuesPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/live-queue"
                      element={
                        <ProtectedRoute requiredRole="admin">
                          <LiveQueuePage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/create-ticket"
                      element={
                        <ProtectedRoute requiredRole="admin">
                          <CreateTicketPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/ticket-history"
                      element={
                        <ProtectedRoute requiredRole="admin">
                          <TicketHistoryPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/reports"
                      element={
                        <ProtectedRoute requiredRole="admin">
                          <ReportsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/settings"
                      element={
                        <ProtectedRoute requiredRole="admin">
                          <SettingsPage />
                        </ProtectedRoute>
                      }
                    />

                    {/* Legacy HTML route redirects */}
                    <Route path="/pages/landing.html" element={<Navigate to="/landing" replace />} />
                    <Route path="/pages/login.html" element={<Navigate to="/login" replace />} />
                    <Route path="/pages/register.html" element={<Navigate to="/register" replace />} />
                    <Route path="/pages/enter-code.html" element={<Navigate to="/enter-code" replace />} />
                    <Route path="/pages/join.html" element={<Navigate to="/join" replace />} />
                    <Route path="/pages/ticket-status.html" element={<Navigate to="/ticket-status" replace />} />
                    <Route path="/pages/customer-dashboard.html" element={<Navigate to="/customer-dashboard" replace />} />
                    <Route path="/pages/dashboard.html" element={<Navigate to="/dashboard" replace />} />
                    <Route path="/pages/branches.html" element={<Navigate to="/branches" replace />} />
                    <Route path="/pages/queues.html" element={<Navigate to="/queues" replace />} />
                    <Route path="/pages/live-queue.html" element={<Navigate to="/live-queue" replace />} />
                    <Route path="/pages/create-ticket.html" element={<Navigate to="/create-ticket" replace />} />
                    <Route path="/pages/ticket-history.html" element={<Navigate to="/ticket-history" replace />} />
                    <Route path="/pages/reports.html" element={<Navigate to="/reports" replace />} />
                    <Route path="/pages/settings.html" element={<Navigate to="/settings" replace />} />
                    <Route path="/pages/display.html" element={<Navigate to="/display" replace />} />

                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </BrowserRouter>
              </AuthProvider>
            </DialogProvider>
          </ToastProvider>
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
