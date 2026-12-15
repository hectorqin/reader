import { useI18n } from '../shared/i18n/index.ts';
import { Icon } from './icon.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';

export interface SearchableSelectOption {
  value: string;
  label: string;
}
export function SearchableSelect({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: SearchableSelectOption[];
  disabled?: boolean;
  onChange: (value: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const selected = options.find((option) => option.value === value),
    filtered = useMemo(() => {
      const text = query.trim().toLocaleLowerCase();
      return text ? options.filter((option) => option.label.toLocaleLowerCase().includes(text)) : options;
    }, [options, query]);
  return (
    <div className="searchable-select" ref={ref}>
      <span className="searchable-select-label">{label}</span>
      <select
        aria-label={label}
        className="searchable-select-native"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {!options.some((option) => option.value === '') && (
          <option key="empty" value="" disabled>
            {t('common.select.chooseSource')}
          </option>
        )}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="searchable-select-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setOpen(!open);
          setQuery('');
        }}
      >
        <span>{selected?.label ?? label}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {open && (
        <div className="searchable-select-menu" role="listbox" aria-label={label}>
          <label className="searchable-select-search">
            <Icon name="search" size={14} />
            <input
              autoFocus
              type="search"
              value={query}
              placeholder={t('common.select.searchPlaceholder')}
              aria-label={t('common.select.searchLabel', { label })}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          <div className="searchable-select-options">
            {filtered.length ? (
              filtered.map((option) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  key={option.value}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                >
                  <span>{option.label}</span>
                  {option.value === value && <Icon name="check" size={14} />}
                </button>
              ))
            ) : (
              <p>{t('common.select.noMatch')}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
