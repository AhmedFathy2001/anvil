'use client';

import RoleSelect from '@/components/RoleSelect';
import type { SelectOption } from '@/components/Select';
import type { GuildRole } from '@/lib/rolesClient';
import { isPingChoice, pingRoleId, type PingChoice } from '@/lib/discordPostPolicy';

const FIXED: SelectOption[] = [
  { value: 'none', label: 'Nobody' },
  { value: 'members', label: '@Members' },
  { value: 'players', label: '@Bingo player' },
];

/** How a ping reads: the fixed ones by name, a picked role as @its name once the roles are known. */
export function pingLabel(choice: PingChoice, roles: GuildRole[]): string {
  const id = pingRoleId(choice);
  if (!id) return FIXED.find((o) => o.value === choice)?.label ?? 'Nobody';
  const role = roles.find((r) => r.id === id);
  return role ? `@${role.name}` : '@a deleted role';
}

/**
 * Who an event post pings: nobody, the member or player role, or any role in the clan's server, with
 * the same "create a new role" shortcut as every other role picker. `inherit` adds a first choice
 * that keeps the clan default (value 'default'), labelled with what that default is.
 */
export default function PingSelect({
  value,
  onChange,
  inherit,
  ariaLabel,
  className,
  disabled,
}: {
  value: PingChoice | 'default';
  onChange: (v: PingChoice | 'default') => void;
  inherit?: PingChoice;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
}) {
  const roleId = value === 'default' ? null : pingRoleId(value);
  return (
    <RoleSelect
      value={roleId ?? value}
      onChange={(v) => {
        if (v === 'default' || isPingChoice(v)) onChange(v);
        else if (v) onChange(`role:${v}`);
      }}
      leadingOptions={(roles) => [
        ...(inherit ? [{ value: 'default', label: `Default (${pingLabel(inherit, roles)})` }] : []),
        ...FIXED,
        // A role that has since been deleted from the server still shows as picked.
        ...(roleId && !roles.some((r) => r.id === roleId) ? [{ value: roleId, label: '@a deleted role' }] : []),
      ]}
      ariaLabel={ariaLabel}
      className={className}
      disabled={disabled}
    />
  );
}
