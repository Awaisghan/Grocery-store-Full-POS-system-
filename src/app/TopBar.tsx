import { HardDrive, LogOut, PanelLeftClose, PanelLeftOpen, ShieldCheck } from 'lucide-react';
import { Badge } from '../components/ui/Badge';

interface TopBarProps {
  title: string;
  version?: string;
  offlineReady: boolean;
  userEmail?: string | null;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onLogout: () => void;
}

export function TopBar({
  title,
  version,
  offlineReady,
  userEmail,
  sidebarCollapsed,
  onToggleSidebar,
  onLogout,
}: TopBarProps) {
  const initial = userEmail ? userEmail.trim().charAt(0).toUpperCase() : 'O';

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="btn"
          style={{ padding: '5px 8px' }}
          onClick={onToggleSidebar}
          title={sidebarCollapsed ? 'Expand Sidebar' : 'Full Counter / Focus Mode'}
        >
          {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          <span style={{ fontSize: 12 }}>
            {sidebarCollapsed ? 'Menu' : 'Focus Mode'}
          </span>
        </button>
        <h1 className="topbar-title">{title}</h1>
      </div>
      <div className="topbar-meta">
        <Badge variant={offlineReady ? 'success' : 'warning'}>
          <HardDrive size={12} />
          {offlineReady ? 'Offline Storage Ready' : 'Storage Check Pending'}
        </Badge>
        <Badge variant="neutral">
          <ShieldCheck size={12} />
          {version ? `v${version}` : 'v0.1.0'}
        </Badge>
        {userEmail && (
          <span className="topbar-user-pill">
            <span className="topbar-user-avatar" aria-hidden="true">
              {initial}
            </span>
            <span>{userEmail}</span>
          </span>
        )}
        <button type="button" className="btn topbar-logout-btn" onClick={onLogout}>
          <LogOut size={13} />
          Logout
        </button>
      </div>
    </header>
  );
}
