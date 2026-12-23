'use client';
import { useEffect, useId, useRef, type ReactNode } from 'react';

export function EntryDialog({
  title,
  steps = [],
  step = 0,
  busy,
  close,
  children,
}: {
  title: string;
  steps?: string[];
  step?: number;
  busy: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const last = useRef(step);
  const id = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    const pane = body.current!;
    pane.scrollTop = 0;
    pane.focus({ preventScroll: true });
    const direction = Math.sign(step - last.current);
    last.current = step;
    if (direction && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const transition = pane.animate(
        [
          { opacity: 0, transform: 'translateX(' + direction * 32 + 'px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 210, easing: 'ease-out' },
      );
      return () => transition.cancel();
    }
  }, [step]);
  return (
    <dialog
      ref={dialog}
      className="city-entry"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="entry-heading">
        <div>
          {steps.length > 0 && <small>Βήμα {step + 1} από {steps.length}</small>}
          <h2 id={id}>{title}</h2>
        </div>
        <button type="button" disabled={busy} onClick={close} aria-label="Κλείσιμο">
          ×
        </button>
      </div>
      {steps.length > 0 && <ol className="entry-steps">
        {steps.map((label, i) => (
          <li key={label} aria-current={i === step ? 'step' : undefined} data-reached={i <= step}>
            <span>{i < step ? '✓' : i + 1}</span> {label}
          </li>
        ))}
      </ol>}
      <div className="entry-body" ref={body} tabIndex={-1} aria-label={steps[step] ?? title} role="group">
        {children}
      </div>
    </dialog>
  );
}
