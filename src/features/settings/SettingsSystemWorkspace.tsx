import { useState } from 'react';
import { AuditLogsView } from '../audit/AuditLogsView';
import { BackupsWorkspace } from '../backups/BackupsWorkspace';
import { SettingsView } from './SettingsView';

interface SettingsSystemWorkspaceProps {
  initialTab?: 'settings' | 'backups' | 'audit';
  onPasswordChanged: () => void;
  onRestored: () => void;
}

export function SettingsSystemWorkspace({
  initialTab = 'settings',
  onPasswordChanged,
  onRestored,
}: SettingsSystemWorkspaceProps) {
  const [tab, setTab] = useState<'settings' | 'backups' | 'audit'>(initialTab);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'settings' ? 'btn-primary' : ''}`}
          onClick={() => setTab('settings')}
        >
          Shop &amp; Printer Settings
        </button>
        <button
          type="button"
          className={`btn ${tab === 'backups' ? 'btn-primary' : ''}`}
          onClick={() => setTab('backups')}
        >
          Local Backups
        </button>
        <button
          type="button"
          className={`btn ${tab === 'audit' ? 'btn-primary' : ''}`}
          onClick={() => setTab('audit')}
        >
          Audit Logs
        </button>
      </div>

      {tab === 'settings' ? (
        <SettingsView onPasswordChanged={onPasswordChanged} />
      ) : tab === 'backups' ? (
        <BackupsWorkspace onRestored={onRestored} />
      ) : (
        <AuditLogsView />
      )}
    </div>
  );
}
