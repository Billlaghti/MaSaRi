import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';

const NAV_ITEMS = [
  { key: 'dashboard', to: '/dashboard', icon: 'space_dashboard', label: 'dashboard' },
  { key: 'liveQueue', to: '/live-queue', icon: 'support_agent', label: 'liveQueue' },
  { key: 'queues', to: '/queues', icon: 'view_list', label: 'queues' },
  { key: 'branches', to: '/branches', icon: 'storefront', label: 'branches' },
  { key: 'reports', to: '/reports', icon: 'bar_chart', label: 'reports' },
  { key: 'settings', to: '/settings', icon: 'settings', label: 'settings' },
];

interface AdminLayoutProps {
  activeKey: string;
  children: React.ReactNode;
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({ activeKey, children }) => {
  const { profile, business, signOut } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogout = async () => {
    await signOut();
    navigate('/landing', { replace: true });
  };

  const displaySubtitle =
    (lang === 'ar' && business?.businessNameAr ? business.businessNameAr : business?.businessName) ||
    profile?.fullName ||
    '';

  return (
    <>
      <header className="topbar glass-card">
        <button
          type="button"
          className="icon-btn sidebar-toggle"
          aria-label="Menu"
          onClick={() => setSidebarOpen((v) => !v)}
        >
          <span className="material-symbols-rounded">menu</span>
        </button>

        <div className="topbar__brand">
          <span className="brand-dot" />
          <span>{t('appName')}</span>
        </div>

        <div className="topbar__actions">
          <button
            type="button"
            className="icon-btn"
            title={t('theme')}
            onClick={toggleTheme}
          >
            <span className="material-symbols-rounded">
              {theme === 'dark' ? 'dark_mode' : 'light_mode'}
            </span>
          </button>
          <button
            type="button"
            className="icon-btn lang-toggle-btn"
            title={t('language')}
            onClick={toggleLang}
          >
            {lang === 'en' ? 'AR' : 'EN'}
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t('logout')}
            onClick={handleLogout}
          >
            <span className="material-symbols-rounded">logout</span>
          </button>
        </div>
      </header>

      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <nav className={`sidebar glass-card ${sidebarOpen ? 'is-open' : ''}`} aria-label="Sidebar">
        <div className="sidebar__brand">
          <span className="brand-dot brand-dot--lg" />
          <div style={{ minWidth: 0 }}>
            <div className="sidebar__title">{t('appName')}</div>
            <div className="sidebar__subtitle" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {displaySubtitle}
            </div>
          </div>
        </div>

        <div className="sidebar__items">
          {NAV_ITEMS.map((item) => {
            const isActive = activeKey === item.key || location.pathname === item.to;
            return (
              <Link
                key={item.key}
                to={item.to}
                className={`sidebar__item ${isActive ? 'is-active' : ''}`}
                onClick={() => setSidebarOpen(false)}
              >
                <span className="material-symbols-rounded">{item.icon}</span>
                <span>{t(item.label)}</span>
              </Link>
            );
          })}
        </div>

        <div className="sidebar__footer">
          <Link
            to="/create-ticket"
            className={`sidebar__item ${activeKey === 'createTicket' ? 'is-active' : ''}`}
            onClick={() => setSidebarOpen(false)}
          >
            <span className="material-symbols-rounded">confirmation_number</span>
            <span>{t('createTicket')}</span>
          </Link>
          <Link
            to="/ticket-history"
            className={`sidebar__item ${activeKey === 'ticketHistory' ? 'is-active' : ''}`}
            onClick={() => setSidebarOpen(false)}
          >
            <span className="material-symbols-rounded">history</span>
            <span>{t('ticketHistory')}</span>
          </Link>
          <Link
            to={business ? `/display?biz=${business.id}` : '/display'}
            className="sidebar__item"
            onClick={() => setSidebarOpen(false)}
          >
            <span className="material-symbols-rounded">tv</span>
            <span>{t('display')}</span>
          </Link>
        </div>
      </nav>

      <main className="app-main">{children}</main>
    </>
  );
};
