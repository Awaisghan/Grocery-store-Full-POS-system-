import { useState } from 'react';
import { Check, Copy, KeyRound, Lock, Phone, RefreshCw } from 'lucide-react';
import type { LicenseStatus } from '../../types/ipc';

interface LicenseActivationViewProps {
  license: LicenseStatus;
  onActivated: (nextStatus: LicenseStatus) => void;
  onRetryStatus: () => void;
}

export function LicenseActivationView({
  license,
  onActivated,
  onRetryStatus,
}: LicenseActivationViewProps) {
  const [keyInput, setKeyInput] = useState('');
  const [activating, setActivating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleCopyMachineId = async () => {
    try {
      await navigator.clipboard.writeText(license.machineId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.license) return;
    const trimmed = keyInput.trim();
    if (!trimmed) {
      setError('Please paste your activation / renewal key.');
      return;
    }

    setActivating(true);
    setError(null);
    try {
      const res = await window.poshak.license.activate({ key: trimmed });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      if (!res.data.isActive) {
        setError(res.data.message || 'Activation failed.');
        return;
      }
      onActivated(res.data);
    } finally {
      setActivating(false);
    }
  };

  const isExpired = license.status === 'EXPIRED';
  const isClockTampered = license.status === 'CLOCK_TAMPERED';

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(145deg, #064e3b 0%, #14532d 55%, #0f172a 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 520,
          background: '#ffffff',
          borderRadius: 16,
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            background: '#14532d',
            color: '#ffffff',
            padding: '20px 24px',
            display: 'flex',
            alignItems: 'center',
            gap: 14,
          }}
        >
          <img
            src="./logo.png"
            alt="S.A Grocery Store"
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              objectFit: 'cover',
              border: '2px solid #f59e0b',
              background: '#ffffff',
            }}
          />
          <div>
            <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '0.01em' }}>
              S.A Grocery Store POS
            </div>
            <div style={{ fontSize: 12.5, color: '#bbf7d0', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Lock size={13} />
              {isExpired
                ? 'Monthly Subscription Renewal Required'
                : isClockTampered
                  ? 'System Date Verification Required'
                  : 'Software Activation Required'}
            </div>
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {license.message && (
            <div
              className={`alert ${isExpired || isClockTampered ? 'alert-error' : ''}`}
              style={{
                marginBottom: 0,
                background: isExpired || isClockTampered ? '#fef2f2' : '#f0fdf4',
                border: `1px solid ${isExpired || isClockTampered ? '#fca5a5' : '#86efac'}`,
                color: isExpired || isClockTampered ? '#991b1b' : '#14532d',
                fontSize: 13,
              }}
            >
              {license.message}
              <div style={{ fontSize: 11.5, marginTop: 4, opacity: 0.85 }}>
                Aap ka tamam store data (products, stock, udhaar, bills) 100% mahfooz hai.
              </div>
            </div>
          )}

          {/* Machine ID Box */}
          <div
            style={{
              background: '#f8fafc',
              border: '1.5px solid #cbd5e1',
              borderRadius: 10,
              padding: '12px 14px',
            }}
          >
            <div style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>
              Step 1 — Yeh Machine ID WhatsApp Karein
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                marginTop: 6,
              }}
            >
              <span
                className="mono"
                style={{
                  fontSize: 20,
                  fontWeight: 800,
                  letterSpacing: '0.06em',
                  color: '#14532d',
                }}
              >
                {license.machineId}
              </span>
              <button
                type="button"
                className="btn"
                style={{ padding: '6px 12px', fontSize: 12.5, fontWeight: 600 }}
                onClick={() => void handleCopyMachineId()}
              >
                {copied ? <Check size={14} color="#15803d" /> : <Copy size={14} />}
                {copied ? 'Copied!' : 'Copy ID'}
              </button>
            </div>
          </div>

          {isClockTampered ? (
            <button type="button" className="btn btn-primary" onClick={onRetryStatus}>
              <RefreshCw size={15} />
              I Fixed System Date — Retry Check
            </button>
          ) : (
            <form onSubmit={(e) => void handleActivate(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <label className="field-label" style={{ fontWeight: 700, color: '#0f172a' }}>
                  Step 2 — Activation / Monthly Renewal Key Paste Karein
                </label>
                <textarea
                  className="input mono"
                  rows={3}
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="SAG1...."
                  style={{ fontSize: 12, resize: 'none', marginTop: 4 }}
                  disabled={activating}
                />
              </div>

              {error && <div className="alert alert-error" style={{ marginBottom: 0 }}>{error}</div>}

              <button
                type="submit"
                className="btn btn-primary"
                disabled={activating || !keyInput.trim()}
                style={{ padding: '11px 16px', fontSize: 14, fontWeight: 700 }}
              >
                <KeyRound size={16} />
                {activating ? 'Verifying Key...' : 'Activate Software'}
              </button>
            </form>
          )}

          {/* Developer Contact Footer */}
          <div
            style={{
              background: '#b91c1c',
              color: '#ffffff',
              borderRadius: 10,
              padding: '10px 14px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              fontSize: 12.5,
            }}
          >
            <div>
              <div style={{ fontWeight: 800 }}>Developed by {license.developerName}</div>
              <div style={{ fontSize: 11.5, opacity: 0.92 }}>{license.developerWebsite}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 13.5 }}>
              <Phone size={14} />
              WhatsApp: {license.developerWhatsapp}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
