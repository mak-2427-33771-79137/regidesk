'use client';
// Shared by the booking screens: the call to /api/booking, and the in-page dialog (no alert, confirm or prompt).
import { useEffect } from 'react';
import { createPortal } from 'react-dom';

export async function call(action, data = {}) {
  const r = await fetch('/api/booking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...data }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { window.location.href = '/login'; throw new Error(j.error); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}

export function Dialog({ title, children, onClose }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  // on document.body, so the page's animation never traps it under the header
  return createPortal(
    <div className="bk-veil" onClick={onClose}>
      <div className="bk-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="bk-dialog-head"><h3>{title}</h3><button className="bk-x" onClick={onClose} aria-label="Close">×</button></div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
