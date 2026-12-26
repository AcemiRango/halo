import { useEffect, useRef, useState, type ReactNode } from "react";
import type { NameRecord, NameStatus } from "../core/types";

/**
 * The mark: one halo seen at an angle, cut into the four arcs that are the four
 * extensions. Large it reads as four parts of one ring, small it settles into a
 * single ellipse, which is what a favicon needs.
 */
const HALO_ARCS = [
  "M8.66 10.59A12.8 6.6 0 0 1 24.06 10.87",
  "M26.49 12.21A12.8 6.6 0 0 1 25.95 20.15",
  "M23.34 21.41A12.8 6.6 0 0 1 7.94 21.13",
  "M5.51 19.79A12.8 6.6 0 0 1 6.05 11.85",
];

export function Ring({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <g transform="rotate(-28 16 16)" fill="none" stroke="var(--accent)" strokeWidth="3.4" strokeLinecap="round">
        {HALO_ARCS.map((d) => <path key={d} d={d} />)}
      </g>
    </svg>
  );
}

export function Avatar({ rec, label, size = 32 }: { rec?: NameRecord | null; label: string; size?: number }) {
  const color = /^#[0-9a-fA-F]{6}$/.test(rec?.records.color ?? "") ? rec!.records.color : "#2A4BC0";
  const raw = rec?.records.avatar ?? "";
  // Only ever load an https or inline image, and fall back to the initial if it fails.
  const img = /^https:\/\//.test(raw) || /^data:image\//.test(raw) ? raw : "";
  const [broken, setBroken] = useState(false);
  return (
    <span className="av" style={{ width: size, height: size, background: color, fontSize: size * 0.42 }}>
      {img && !broken
        ? <img src={img} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : label.slice(0, 1).toUpperCase()}
    </span>
  );
}

const STATUS: Record<NameStatus, [string, string]> = {
  available: ["ok", "Available"],
  // A name being owned is information, not an error, so it stays neutral.
  // Red is kept for a name nobody can register.
  active: ["mute", "Taken"],
  grace: ["warn", "Grace period"],
  premium: ["acc", "Premium"],
  reserved: ["mute", "Reserved"],
  invalid: ["bad", "Invalid"],
};

export function StatusPill({ status, mine }: { status: NameStatus; mine?: boolean }) {
  const [cls, text] = mine && status === "active" ? ["acc", "Yours"] : STATUS[status];
  return <span className={`pill ${cls}`}>{text}</span>;
}

export function Pill({ tone, children }: { tone: "ok" | "bad" | "warn" | "acc" | "mute"; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function Stepper({ value, onChange, min = 1, max = 10, unit = "yr", label }: {
  value: number; onChange(v: number): void; min?: number; max?: number; unit?: string; label: string;
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`Fewer ${unit}`}>−</button>
      <output className="tnum">{value} {unit}</output>
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`More ${unit}`}>+</button>
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" disabled={disabled}
      onClick={() => onChange(!checked)}><span /></button>
  );
}

export function Modal({ open, onClose, title, children, wide }: {
  open: boolean; onClose(): void; title: string; children: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && (
        <div className="dlg-body">
          <div className="dlg-head">
            <h3>{title}</h3>
            <button className="icon-btn" onClick={onClose} aria-label="Close">×</button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        // Older browsers and insecure origins: a hidden field still works.
        const el = document.createElement("textarea");
        el.value = text; el.setAttribute("readonly", ""); el.style.position = "fixed"; el.style.opacity = "0";
        document.body.appendChild(el); el.select(); document.execCommand("copy"); el.remove();
      }
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1500);
    } catch { /* clipboard blocked: the text is on screen to select */ }
  };
  return (
    <button type="button" className={`btn sm copy-btn${done ? " copied" : ""}`} onClick={copy} aria-live="polite">
      {done ? "Copied" : label}
    </button>
  );
}
