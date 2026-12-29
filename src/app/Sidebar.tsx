import { NAV_GROUPS, normalizeSidebarModule, type ModuleId } from './navConfig';

interface SidebarProps {
  activeModule: ModuleId;
  collapsed?: boolean;
  onSelect: (id: ModuleId) => void;
}

export function Sidebar({ activeModule, collapsed = false, onSelect }: SidebarProps) {
  const activeKey = normalizeSidebarModule(activeModule);

  return (
    <aside
      className={`sidebar${collapsed ? ' sidebar-collapsed' : ''}`}
      aria-label="Primary navigation"
    >
      <div className="sidebar-brand">
        <div className="sidebar-brand-identity">
          <div className="sidebar-brand-mark">
            <img src="./logo.png" alt="S.A Grocery Store logo" />
          </div>
          {!collapsed && (
            <div>
              <span className="sidebar-brand-title">S.A Grocery</span>
              <span className="sidebar-brand-sub">Fresh Supermart &amp; POS</span>
            </div>
          )}
        </div>
        {!collapsed && <span className="sidebar-offline-pill">Offline</span>}
      </div>

      <nav className="sidebar-nav">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="nav-group">
            {!collapsed && <div className="nav-group-label">{group.label}</div>}
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = item.id === activeKey;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={collapsed ? item.label : undefined}
                  className={`nav-item ${isActive ? 'active' : ''}`}
                  onClick={() => onSelect(item.id)}
                >
                  <span className="nav-item-left">
                    <span
                      style={{
                        width: 26,
                        height: 26,
                        borderRadius: 7,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: isActive ? item.color : `${item.color}22`,
                        color: isActive ? '#ffffff' : item.color,
                        flexShrink: 0,
                      }}
                    >
                      <Icon size={15} strokeWidth={2.2} />
                    </span>
                    {!collapsed && <span className="nav-item-label">{item.label}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {!collapsed && (
        <div className="sidebar-dev-footer">
          <div className="sidebar-dev-credit">
            <span className="dev-white">Developed by </span>
            <span className="dev-red">Awais Ghani</span>
          </div>
          <div className="sidebar-dev-url">www.codxpy.com</div>
        </div>
      )}
    </aside>
  );
}
