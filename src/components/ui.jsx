import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export function IconButton({ label, children, className = '', type = 'button', ...props }) {
  return (
    <button type={type} className={`icon-btn ${className}`} aria-label={label} title={label} {...props}>
      {children}
    </button>
  );
}

/** Native dialog: it traps focus, closes with Esc and returns focus by itself. */
export function Dialog({ title, onClose, children, className = '', keepOpen = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${className}`}
      aria-label={title}
      onClose={(e) => e.target === ref.current && onClose()}
      onClick={(e) => !keepOpen && e.target === ref.current && ref.current.close()}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2>{title}</h2>
          <IconButton label="Close" onClick={() => ref.current.close()}><X size={20} /></IconButton>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Confirm({ title, text, action, onConfirm, onClose }) {
  return (
    <Dialog title={title} onClose={onClose} className="small">
      <p>{text}</p>
      <div className="row end">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn danger" onClick={() => { onConfirm(); onClose(); }}>{action}</button>
      </div>
    </Dialog>
  );
}

/** A button that opens a small menu. children receives a function that closes it. */
export function Menu({ label, icon, className = '', align = 'left', up, children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const [flip, setFlip] = useState(false); // open downwards when there is more space there
  const toggle = () => {
    const { top, bottom } = ref.current.getBoundingClientRect();
    const below = window.innerHeight - bottom;
    setFlip(up && below > top);
    ref.current.style.setProperty('--room', `${up ? Math.max(top, below) : below}px`);
    setOpen(!open);
  };
  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => !ref.current?.contains(e.target) && setOpen(false);
    const escape = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      ref.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button type="button" className={className || 'icon-btn'} aria-label={label} title={label} aria-expanded={open} onClick={toggle}>
        {icon}
      </button>
      {open && <div className={`menu-panel ${align} ${up && !flip ? 'up' : ''}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

export function MenuItem({ icon, children, ...props }) {
  return <button type="button" className="menu-item" {...props}>{icon}<span>{children}</span></button>;
}

export function Switch({ label, hint, checked, onChange }) {
  return (
    <label className="switch">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
  return undefined;
}
