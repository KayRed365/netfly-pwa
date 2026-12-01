import { useMemo, useState } from 'react';
import { Globe, ChevronDown } from 'lucide-react';
import { CountryFlag } from '@/components/ui/channel-card';
import type { Channel } from '@/lib/api';

/**
 * Tri par pays, repris du Netfly Player (netfly-live.js, .fb / .fb.on) :
 * une barre de drapeaux distincts plutot qu'un melange, avec le cas
 * "aucun pays selectionne" (Tous les pays) et le cas "pays selectionne".
 *
 * Rendu volontairement compact : drapeau 24x16 (dimensions exactes du Player),
 * libelle court, compteur. Repliable quand il y a beaucoup de pays.
 */

interface CountryOption {
  code: string;
  label: string;
  count: number;
}

interface CountryFlagBarProps {
  channels: Channel[];
  value: string;
  onChange: (code: string) => void;
  /** Nombre de pays visibles avant le bouton "Tout voir". */
  collapsedCount?: number;
}

export default function CountryFlagBar({
  channels,
  value,
  onChange,
  collapsedCount = 14,
}: CountryFlagBarProps) {
  const [expanded, setExpanded] = useState(false);

  const countries = useMemo<CountryOption[]>(() => {
    const map = new Map<string, CountryOption>();
    for (const ch of channels) {
      const code = (ch.country_code || '').toUpperCase();
      if (!code || code.length !== 2) continue;
      const existing = map.get(code);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(code, { code, label: ch.country || code, count: 1 });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label)
    );
  }, [channels]);

  if (countries.length === 0) return null;

  const visible = expanded ? countries : countries.slice(0, collapsedCount);
  const hiddenCount = countries.length - visible.length;

  return (
    <div className="surface-panel p-2.5">
      <div
        className={
          expanded
            ? 'flex flex-wrap gap-1.5'
            : 'flex gap-1.5 overflow-x-auto scrollbar-hide pb-1'
        }
      >
        <button
          type="button"
          onClick={() => onChange('all')}
          aria-pressed={value === 'all'}
          className={`flex shrink-0 flex-col items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[10px] font-medium transition-all duration-200 ${
            value === 'all'
              ? 'neon-gold'
              : 'border-transparent text-muted-foreground hover:bg-white/5 hover:text-foreground'
          }`}
        >
          <Globe className="h-4 w-4" />
          <span className="leading-none">Tous</span>
        </button>

        {visible.map((c) => (
          <button
            key={c.code}
            type="button"
            onClick={() => onChange(value === c.code ? 'all' : c.code)}
            aria-pressed={value === c.code}
            title={`${c.label} · ${c.count} chaînes`}
            className={`flex w-[58px] shrink-0 flex-col items-center gap-1 rounded-xl border px-1 py-1.5 text-[10px] font-medium transition-all duration-200 ${
              value === c.code
                ? 'neon-gold'
                : 'border-transparent text-muted-foreground hover:bg-white/5 hover:text-foreground'
            }`}
          >
            <CountryFlag code={c.code} size="sm" />
            <span className="w-full truncate text-center leading-none">{c.label}</span>
            <span className="text-[9px] opacity-60">{c.count}</span>
          </button>
        ))}

        {hiddenCount > 0 && !expanded && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="flex shrink-0 flex-col items-center gap-1 rounded-xl border border-transparent px-2.5 py-1.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground"
          >
            <ChevronDown className="h-4 w-4" />
            <span className="leading-none">+{hiddenCount}</span>
          </button>
        )}
      </div>

      {expanded && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="mt-2 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
        >
          Réduire la liste des pays
        </button>
      )}
    </div>
  );
}
