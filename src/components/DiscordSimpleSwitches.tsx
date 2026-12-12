'use client';

import Switch from '@/components/Switch';
import type { SwitchState } from '@/lib/discordSimpleSwitches';

export interface SimpleSwitchRow {
  key: string;
  label: string;
  help: string;
  state: SwitchState;
}

/**
 * The few plain on/off answers above a Discord "Advanced" fold (lib/discordSimpleSwitches). A row
 * whose settings were picked one by one in Advanced reads Custom, with a way to see them there.
 */
export default function DiscordSimpleSwitches({
  rows,
  onSet,
  onShowAdvanced,
  disabled,
}: {
  rows: SimpleSwitchRow[];
  onSet: (key: string, on: boolean) => void;
  /** Opens the Advanced fold at the post-by-post list. */
  onShowAdvanced: () => void;
  disabled?: boolean;
}) {
  return (
    <ul className="divide-y divide-card-border-soft rounded-xl border border-card-border">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
          <Switch
            checked={r.state === 'on'}
            mixed={r.state === 'custom'}
            onChange={(on) => onSet(r.key, on)}
            disabled={disabled}
            className="min-h-11 min-w-0 flex-[1_1_260px]"
          >
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">{r.label}</span>
              <span className="block text-[12px] text-text-muted">{r.help}</span>
            </span>
          </Switch>
          {r.state === 'custom' && (
            <span className="flex items-center gap-2 text-[12px]">
              <span className="rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-gold">Custom</span>
              <button type="button" onClick={onShowAdvanced} className="min-h-11 px-1 text-gold underline-offset-2 hover:underline">
                See in Advanced
              </button>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
