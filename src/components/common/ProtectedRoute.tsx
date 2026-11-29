import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import type { UserRole } from '../../types/models';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requiredRole?: UserRole;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, requiredRole }) => {
  const { firebaseUser, profile, loading, needsOnboarding } = useAuth();

  if (loading) {
    return (
      <div className="login-screen">
        <div className="login-card glass-card">
          <div className="skeleton-row">
            <div className="skeleton skeleton--pill" />
            <div className="skeleton skeleton--line" />
          </div>
          <div className="skeleton-row">
            <div className="skeleton skeleton--line" />
          </div>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <Navigate to="/login" replace />;
  }

  if (needsOnboarding || !profile) {
    return <Navigate to="/register" replace />;
  }

  if (requiredRole && profile.role !== requiredRole) {
    return (
      <Navigate
        to={profile.role === 'admin' ? '/dashboard' : '/customer-dashboard'}
        replace
      />
    );
  }

  return <>{children}</>;
};
