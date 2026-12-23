import { useCallback, useEffect, useState } from 'react';
import { Layout } from './app/Layout';
import { ALL_NAV_ITEMS, normalizeSidebarModule, type ModuleId } from './app/navConfig';
import { Badge } from './components/ui/Badge';
import { Card } from './components/ui/Card';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { LoginView } from './features/auth/LoginView';
import { SetupOwnerView } from './features/auth/SetupOwnerView';
import { LicenseActivationView } from './features/license/LicenseActivationView';
import { RenewalNoticeBanner } from './features/license/RenewalNoticeBanner';
import { ProductsWorkspace } from './features/products/ProductsWorkspace';
import { PurchasesSuppliersWorkspace } from './features/purchases/PurchasesSuppliersWorkspace';
import { PosWorkspace } from './features/pos/PosWorkspace';
import { ReturnsWorkspace } from './features/returns/ReturnsWorkspace';
import { CustomersWorkspace } from './features/customers/CustomersWorkspace';
import { CashExpensesWorkspace } from './features/cash/CashExpensesWorkspace';
import { DashboardWorkspace } from './features/dashboard/DashboardWorkspace';
import { ReportsWorkspace } from './features/reports/ReportsWorkspace';
import { SettingsSystemWorkspace } from './features/settings/SettingsSystemWorkspace';
import type { AuthStatus, LicenseStatus, SystemHealth, SystemInfo } from './types/ipc';

export function App() {
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatus | null>(null);
  const [licenseChecked, setLicenseChecked] = useState<boolean>(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const fetchLicenseStatus = useCallback(async () => {
    if (!window.poshak?.license) {
      return null as LicenseStatus | null;
    }
    const res = await window.poshak.license.getStatus();
    return res.ok ? res.data : null;
  }, []);

  const refreshLicense = useCallback(async () => {
    const lic = await fetchLicenseStatus();
    setLicenseStatus(lic);
    setLicenseChecked(true);
  }, [fetchLicenseStatus]);

  const fetchAuthStatus = useCallback(async () => {
    if (!window.poshak?.auth) {
      return {
        status: null as AuthStatus | null,
        error: 'Electron IPC bridge is unavailable. Launch inside Electron desktop window.',
      };
    }
    const res = await window.poshak.auth.getStatus();
    if (!res.ok) {
      return { status: null, error: res.error.message };
    }
    return { status: res.data, error: null };
  }, []);

  const fetchSystemStatus = useCallback(async () => {
    if (!window.poshak?.system) {
      return {
        info: null,
        health: null,
        error: 'Electron IPC bridge is unavailable.',
      };
    }

    const [infoRes, healthRes] = await Promise.all([
      window.poshak.system.getInfo(),
      window.poshak.system.healthCheck(),
    ]);

    return {
      info: infoRes.ok ? infoRes.data : null,
      health: healthRes.ok ? healthRes.data : null,
      error: !infoRes.ok
        ? infoRes.error.message
        : !healthRes.ok
          ? healthRes.error.message
          : null,
    };
  }, []);

  const refreshAuthAndSystem = useCallback(async () => {
    const authRes = await fetchAuthStatus();
    setAuthStatus(authRes.status);
    setAuthError(authRes.error);

    if (authRes.status?.authenticated) {
      setLoading(true);
      const sysRes = await fetchSystemStatus();
      setInfo(sysRes.info);
      setHealth(sysRes.health);
      setError(sysRes.error);
      setLoading(false);
    } else {
      setInfo(null);
      setHealth(null);
    }
  }, [fetchAuthStatus, fetchSystemStatus]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchLicenseStatus(), fetchAuthStatus()])
      .then(async ([licRes, authRes]) => {
        if (cancelled) return;
        setLicenseStatus(licRes);
        setLicenseChecked(true);
        setAuthStatus(authRes.status);
        setAuthError(authRes.error);

        if (authRes.status?.authenticated) {
          const sysRes = await fetchSystemStatus();
          if (cancelled) return;
          setInfo(sysRes.info);
          setHealth(sysRes.health);
          setError(sysRes.error);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLicenseChecked(true);
        setAuthError(err instanceof Error ? err.message : 'Failed to check authentication.');
      });
    return () => {
      cancelled = true;
    };
  }, [fetchLicenseStatus, fetchAuthStatus, fetchSystemStatus]);

  const handleRefreshSystem = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchSystemStatus();
      setInfo(res.info);
      setHealth(res.health);
      setError(res.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to query system status.');
    } finally {
      setLoading(false);
    }
  }, [fetchSystemStatus]);

  const handleLogout = useCallback(async () => {
    if (!window.poshak?.auth) return;
    await window.poshak.auth.logout();
    setInfo(null);
    setHealth(null);
    setActiveModule('dashboard');
    await refreshAuthAndSystem();
  }, [refreshAuthAndSystem]);

  if (authError) {
    return (
      <div style={{ padding: 32, maxWidth: 520, margin: '64px auto' }}>
        <Card title="S.A Grocery Store Startup Error">
          <Badge variant="danger">{authError}</Badge>
        </Card>
      </div>
    );
  }

  if (!licenseChecked || !authStatus) {
    return (
      <div style={{ padding: 32, maxWidth: 420, margin: '64px auto' }}>
        <Card title="S.A Grocery Store">
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>Checking security status...</p>
        </Card>
      </div>
    );
  }

  if (licenseStatus && !licenseStatus.isActive) {
    return (
      <ErrorBoundary>
        <LicenseActivationView
          license={licenseStatus}
          onActivated={(next) => setLicenseStatus(next)}
          onRetryStatus={() => void refreshLicense()}
        />
      </ErrorBoundary>
    );
  }

  if (!authStatus.isSetupComplete) {
    return (
      <ErrorBoundary>
        <SetupOwnerView onSuccess={() => void refreshAuthAndSystem()} />
      </ErrorBoundary>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <ErrorBoundary>
        <LoginView onSuccess={() => void refreshAuthAndSystem()} />
      </ErrorBoundary>
    );
  }

  const normalizedKey = normalizeSidebarModule(activeModule);
  const activeNav = ALL_NAV_ITEMS.find((item) => item.id === normalizedKey) ?? ALL_NAV_ITEMS[0];

  return (
    <ErrorBoundary>
      <Layout
        activeModule={activeModule}
        activeTitle={activeNav.label}
        onSelectModule={setActiveModule}
        version={info?.version}
        offlineReady={health?.status === 'ready'}
        userEmail={authStatus.user?.email}
        onLogout={() => void handleLogout()}
      >
        {licenseStatus && (
          <div style={{ margin: '-16px -16px 14px -16px' }}>
            <RenewalNoticeBanner
              license={licenseStatus}
              onRenewed={(next) => setLicenseStatus(next)}
            />
          </div>
        )}
        {normalizedKey === 'dashboard' ? (
          <DashboardWorkspace
            info={info}
            health={health}
            systemError={error}
            systemLoading={loading}
            onRefreshSystem={() => void handleRefreshSystem()}
            onNavigate={setActiveModule}
          />
        ) : normalizedKey === 'products' ? (
          <ProductsWorkspace
            key={activeModule}
            initialTab={
              activeModule === 'inventory-expiry'
                ? 'expiry'
                : activeModule === 'inventory'
                  ? 'live-stock'
                  : activeModule === 'barcodes'
                    ? 'labels'
                    : 'products'
            }
          />
        ) : normalizedKey === 'purchases' ? (
          <PurchasesSuppliersWorkspace
            key={activeModule}
            initialTab={activeModule === 'suppliers' ? 'suppliers' : 'purchases'}
          />
        ) : normalizedKey === 'pos' ? (
          <PosWorkspace />
        ) : normalizedKey === 'returns' ? (
          <ReturnsWorkspace />
        ) : normalizedKey === 'customers' ? (
          <CustomersWorkspace />
        ) : normalizedKey === 'cash' ? (
          <CashExpensesWorkspace
            key={activeModule}
            initialTab={activeModule === 'expenses' ? 'expenses' : 'cash'}
          />
        ) : normalizedKey === 'reports-pl' ? (
          <ReportsWorkspace
            key={activeModule}
            initialTab={activeModule === 'reports-stock' ? 'stock' : 'pl'}
          />
        ) : (
          <SettingsSystemWorkspace
            key={activeModule}
            initialTab={
              activeModule === 'backups'
                ? 'backups'
                : activeModule === 'audit'
                  ? 'audit'
                  : 'settings'
            }
            onPasswordChanged={() => void refreshAuthAndSystem()}
            onRestored={() => void refreshAuthAndSystem()}
          />
        )}
      </Layout>
    </ErrorBoundary>
  );
}

export default App;
