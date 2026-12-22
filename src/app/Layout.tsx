import { useState, type ReactNode } from 'react';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import type { ModuleId } from './navConfig';

interface LayoutProps {
  activeModule: ModuleId;
  activeTitle: string;
  onSelectModule: (id: ModuleId) => void;
  version?: string;
  offlineReady: boolean;
  userEmail?: string | null;
  onLogout: () => void;
  children: ReactNode;
}

export function Layout({
  activeModule,
  activeTitle,
  onSelectModule,
  version,
  offlineReady,
  userEmail,
  onLogout,
  children,
}: LayoutProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  return (
    <div className="app-shell">
      <Sidebar
        activeModule={activeModule}
        collapsed={sidebarCollapsed}
        onSelect={onSelectModule}
      />
      <div className="main-area">
        <TopBar
          title={activeTitle}
          version={version}
          offlineReady={offlineReady}
          userEmail={userEmail}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
          onLogout={onLogout}
        />
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}
