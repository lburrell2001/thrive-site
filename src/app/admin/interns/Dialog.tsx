'use client';

import { useEffect, useId, useRef } from 'react';
import w from '../crm/workspace.module.css';

/** A titled dialog. Escape closes it; a click outside doesn't, so typed work isn't lost. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);
  return (
    <>
      <div className={w.paletteBack} style={{ zIndex: 60 }} />
      <div ref={box} className={w.dialog} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} style={{ outline: 'none' }}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <h2 id={id} className={w.dialogTitle} style={{ marginBottom: 16 }}>{title}</h2>
        {children}
      </div>
    </>
  );
}
