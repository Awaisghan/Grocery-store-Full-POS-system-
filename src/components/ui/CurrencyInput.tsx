import { useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type Ref } from 'react';
import {
  cleanPastedPkrInput,
  isAllowedIntermediatePkrInput,
  validatePkrInput,
} from '../../utils/currencyInput';

interface CurrencyInputProps {
  label: string;
  value: string;
  onChange: (nextValue: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  error?: string | null;
  compact?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: (e: FocusEvent<HTMLInputElement>) => void;
  inputStyle?: CSSProperties;
  containerStyle?: CSSProperties;
}

export function CurrencyInput({
  label,
  value,
  onChange,
  required = true,
  disabled = false,
  placeholder = '0.00',
  error: externalError,
  compact = false,
  inputRef,
  onKeyDown,
  onBlur,
  inputStyle,
  containerStyle,
}: CurrencyInputProps) {
  const [touched, setTouched] = useState(false);

  const validation = validatePkrInput(value, { required });
  const displayError = externalError ?? (touched && !validation.valid ? validation.error : null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    if (isAllowedIntermediatePkrInput(next)) {
      onChange(next);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const cleaned = cleanPastedPkrInput(e.clipboardData.getData('text'));
    onChange(cleaned);
    setTouched(true);
  };

  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: compact ? 2 : 4, fontSize: compact ? 12 : 13 }}>
      {label && <span style={{ fontWeight: 500 }}>{label}</span>}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          borderRadius: 6,
          border: `1px solid ${displayError ? 'var(--danger)' : 'var(--border-strong)'}`,
          background: disabled ? 'var(--bg-subtle)' : 'var(--bg-surface)',
          overflow: 'hidden',
          ...containerStyle,
        }}
      >
        {!compact && (
          <span
            style={{
              padding: '7px 10px',
              background: 'var(--bg-subtle)',
              color: 'var(--text-secondary)',
              borderRight: '1px solid var(--border-color)',
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            PKR
          </span>
        )}
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          value={value}
          disabled={disabled}
          required={required}
          placeholder={compact ? '0' : placeholder}
          aria-invalid={Boolean(displayError)}
          onChange={handleChange}
          onPaste={handlePaste}
          onKeyDown={onKeyDown}
          onBlur={(e) => {
            setTouched(true);
            onBlur?.(e);
          }}
          className="tabular-nums"
          style={{
            flex: 1,
            width: '100%',
            minWidth: 0,
            padding: compact ? '4px 6px' : '7px 10px',
            border: 'none',
            outline: 'none',
            background: 'transparent',
            fontFamily: 'inherit',
            fontSize: compact ? 12.5 : 14,
            textAlign: compact ? 'right' : 'left',
            ...inputStyle,
          }}
        />
      </div>
      {displayError && (
        <span role="alert" style={{ fontSize: 11, color: 'var(--danger)' }}>
          {displayError}
        </span>
      )}
    </label>
  );
}
