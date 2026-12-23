import { useEffect, useState } from 'react';
import { Bell, KeyRound, X } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import type { LicenseStatus } from '../../types/ipc';

interface RenewalNoticeBannerProps {
  license: LicenseStatus;
  onRenewed: (nextStatus: LicenseStatus) => void;
}

const AUTO_DISMISS_MS = 60_000; // 1 minute

export function RenewalNoticeBanner({ license, onRenewed }: RenewalNoticeBannerProps) {
  const [dismissed, setDismissed] = useState(false);
  const [renewModalOpen, setRenewModalOpen] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Auto-dismiss the notification banner after 1 minute (60s)
  useEffect(() => {
    if (!license.showRenewalNotice || dismissed || renewModalOpen) return;
    const timer = setTimeout(() => {
      setDismissed(true);
    }, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [license.showRenewalNotice, dismissed, renewModalOpen]);

  if (!license.showRenewalNotice || (dismissed && !renewModalOpen)) {
    return null;
  }

  const handleRenewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.license || !keyInput.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await window.poshak.license.activate({ key: keyInput.trim() });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setRenewModalOpen(false);
      setKeyInput('');
      setDismissed(true);
      onRenewed(res.data);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {!dismissed && (
        <div
          style={{
            background: '#fffbeb',
            borderBottom: '2px solid #f59e0b',
            color: '#78350f',
            padding: '8px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            fontSize: 12.5,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Bell size={15} color="#d97706" />
            <span>
              <strong>Monthly Renewal Reminder ({license.expiresOn}):</strong>{' '}
              Subscription {license.monthlyFeeDisplay} renew karwayein —{' '}
              <strong>{license.developerName}</strong> (WhatsApp:{' '}
              <strong>{license.developerWhatsapp}</strong> · {license.developerWebsite})
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => setRenewModalOpen(true)}
            >
              <KeyRound size={13} />
              Enter Renewal Key
            </button>
            <button
              type="button"
              aria-label="Close renewal notification"
              className="btn"
              style={{ padding: '4px 7px', fontSize: 12 }}
              onClick={() => setDismissed(true)}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <Modal
        open={renewModalOpen}
        title="Renew Monthly Subscription"
        onClose={() => setRenewModalOpen(false)}
        maxWidth={480}
      >
        <form onSubmit={(e) => void handleRenewSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 12.5, color: '#475569' }}>
            Machine ID: <strong className="mono">{license.machineId}</strong> · Current Expiry:{' '}
            <strong>{license.expiresOn}</strong>
          </div>
          <div>
            <label className="field-label">Paste New Monthly Renewal Key</label>
            <textarea
              className="input mono"
              rows={3}
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="SAG1...."
              style={{ fontSize: 12, resize: 'none' }}
              disabled={submitting}
            />
          </div>
          {error && <div className="alert alert-error" style={{ marginBottom: 0 }}>{error}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setRenewModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting || !keyInput.trim()}>
              {submitting ? 'Activating...' : 'Activate Renewal'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
