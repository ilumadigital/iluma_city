'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { cityDate, cityLocalDateTime, maskCityDate, parseCityDate } from '@/lib/city-dates';
import { CitySymbol } from './city-symbol';

type Props = {
  value?: string;
  defaultValue?: string;
  onValueChange?: (iso: string) => void;
  name?: string;
  withTime?: boolean;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  title?: string;
  style?: CSSProperties;
  clearIncomplete?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
};

// Only the visible field handles validation. The named field carries the same
// ISO value that existing FormData handlers and API endpoints expect.
export function CityDateInput({
  value, defaultValue = '', onValueChange, name, withTime = false, min, max,
  required, disabled, readOnly, autoFocus, title, style, inputRef, clearIncomplete,
}: Props) {
  const localRef = useRef<HTMLInputElement>(null);
  const input = inputRef ?? localRef;
  const picker = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const format = withTime ? cityLocalDateTime : cityDate;
  const hint = withTime ? 'dd/mm/yyyy hh:mm' : 'dd/mm/yyyy';
  const [draft, setDraft] = useState<{ source?: string; text: string } | null>(null);
  const [touched, setTouched] = useState(false);
  // A new selection from the parent (e.g. Today or a template) replaces
  // any incomplete edit. Never copy a changed value back to the parent.
  if (draft && draft.source !== value) setDraft(null);
  const current = value ?? defaultValue;
  const text = draft?.text ?? (current ? format(current) : '');
  const iso = parseCityDate(text, withTime);
  const error = !text ? '' : !iso ? 'Συμπλήρωσε έγκυρη ημερομηνία (' + hint + ').'
    : min && iso < min ? 'Από ' + format(min) + ' και μετά.'
    : max && iso > max ? 'Έως και ' + format(max) + '.' : '';

  useLayoutEffect(() => { input.current?.setCustomValidity(error); }, [error, input]);
  useEffect(() => {
    const form = input.current?.form;
    const reset = () => { setDraft(null); setTouched(false); };
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, [input]);

  function edit(next: string) {
    setTouched(false);
    const parsed = parseCityDate(next, withTime);
    // Templates read parent state outside a form. Clear their stale value
    // while typing, but don't refetch date filters for incomplete input.
    const publish = !next || parsed !== null || clearIncomplete;
    const source = publish && value !== undefined ? parsed ?? '' : value;
    setDraft({ text: next, source });
    if (publish) onValueChange?.(parsed ?? '');
  }

  // The keyboard stays on the day-first editor instead of entering invisible
  // native month/day segments. The picker remains available via Alt+Down.
  return <span className="city-date">
    <span className="city-date-control">
      <input ref={input} type="text" inputMode="numeric" autoComplete="off" dir="ltr"
        placeholder={hint} value={text} required={required} disabled={disabled}
        readOnly={readOnly} autoFocus={autoFocus} title={title ?? hint} style={style}
        aria-invalid={touched && !!error} aria-describedby={touched && error ? errorId : undefined}
        onKeyDown={event => {
          if (event.altKey && event.key === 'ArrowDown' && picker.current?.showPicker) {
            event.preventDefault();
            picker.current.showPicker();
          }
        }}
        onBlur={() => setTouched(true)} onInvalid={() => setTouched(true)}
        onChange={event => {
          const field = event.currentTarget;
          const append = field.selectionStart === field.value.length && !(event.nativeEvent as InputEvent).inputType?.startsWith('delete');
          edit(append ? maskCityDate(field.value, withTime) : field.value);
        }} />
      {name && <input type="hidden" name={name} disabled={disabled} value={iso ?? ''} />}
      {!readOnly && <span className="city-date-picker">
        <CitySymbol name="calendar-days" size={18} />
        <input ref={picker} tabIndex={-1} type={withTime ? 'datetime-local' : 'date'} aria-label="Επιλογή από ημερολόγιο"
          disabled={disabled} min={min} max={max} value={error ? '' : iso ?? ''}
          onChange={event => edit(event.target.value ? format(event.target.value) : '')}
          aria-keyshortcuts="Alt+ArrowDown"
          onKeyDown={event => {
            if (event.key.length === 1 && event.key !== ' ') {
              event.preventDefault();
              input.current?.focus();
            }
          }} />
      </span>}
    </span>
    {touched && error && <small id={errorId} role="alert">{error}</small>}
  </span>;
}
