import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/**
 * PHASE 2.1 (QA 2026-12-17) — briques « DA Netflix » des paramètres :
 * cartes cliquables avec icône + description + chevron, chips d'options
 * (segmenté blanc sur actif), sliders libellés avec valeur live.
 * Fini les <select> et checkboxes empilés.
 */

export function SettingsCard({ to, icon: Icon, title, desc, testid }: {
  to: string; icon: LucideIcon; title: string; desc: string; testid?: string;
}) {
  return (
    <Link to={to} className="set-card !flex items-center gap-4 !p-4 !no-underline group" data-testid={testid}>
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/8 group-hover:bg-[var(--gold-bright)]/15 transition-colors">
        <Icon className="h-5 w-5 text-[var(--gold-bright)]" strokeWidth={1.75} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-white">{title}</span>
        <span className="block truncate text-[13px] text-white/45">{desc}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-white/35" />
    </Link>
  );
}

export function OptionChips<K extends string | number>({ value, options, onChange, testid, ariaLabel }: {
  value: K;
  options: Array<{ v: K; label: string }>;
  onChange: (v: K) => void;
  testid?: string;
  ariaLabel?: string;
}) {
  return (
    <div className="set-seg !flex-wrap" role="group" aria-label={ariaLabel} data-testid={testid}>
      {options.map(({ v, label }) => (
        <button
          key={String(v)}
          type="button"
          className={`set-seg-btn ${value === v ? 'on' : ''}`}
          aria-pressed={value === v}
          onClick={() => onChange(v)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function SliderRow({ title, min, max, step, value, unit, onChange, testid }: {
  title: string; min: number; max: number; step: number; value: number; unit?: string;
  onChange: (v: number) => void; testid?: string;
}) {
  return (
    <div className="pf-row !block">
      <div className="mb-2 flex items-center justify-between">
        <p>{title}</p>
        <span className="rounded-md bg-white/10 px-2 py-0.5 text-[12px] font-semibold text-white" data-testid={testid ? `${testid}-value` : undefined}>
          {value}{unit || ''}
        </span>
      </div>
      <input
        className="set-range w-full"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={title}
        data-testid={testid}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}
