// Role panels: posts in the clan's Discord with buttons (or a dropdown) that let members pick their
// own roles — pings, region, account type. Clicking a button again takes the role back off.
//
// Roles people EARN (rank, supporter, event winner…) never go on a panel: Anvil gives those itself,
// through role sync. A panel role that role sync also manages would have the two fight, so the
// admin route refuses one.
//
// Stored as one JSON setting per clan (ROLE_PANELS_KEY), like the rank rules: a clan has a handful
// of panels and nothing queries across them. The posted message is addressed by channelId+messageId.
//
// Pure (no db): the admin route, the click handler and the tests all read it.

export type PanelStyle = 'buttons' | 'menu';
export type PanelPick = 'many' | 'one';

export interface RolePanelItem {
  /** Stable within the panel; part of the button's custom_id, so never reused for another role. */
  id: string;
  label: string;
  roleId: string;
  /** Only members on the clan's roster may take it; guests get told to link their account. */
  membersOnly: boolean;
  /** Shown under the option in a dropdown. Buttons have no room for it. */
  description: string;
}

export interface RolePanel {
  id: string;
  title: string;
  body: string;
  style: PanelStyle;
  pick: PanelPick;
  items: RolePanelItem[];
  channelId: string | null;
  messageId: string | null;
  postedAt: string | null;
}

export const ROLE_PANELS_KEY = 'discord_role_panels';
export const MAX_PANELS = 10;
/** Discord's caps: 5 rows of 5 buttons, or 25 options in one dropdown. */
export const MAX_ITEMS = 25;
export const LIMIT = { title: 100, body: 1500, label: 80, description: 100 } as const;

const ID_RE = /^[a-z0-9]{1,12}$/;
const SNOWFLAKE_RE = /^\d{5,25}$/;

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function text(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** A short random id, safe inside a custom_id. */
export function newId(): string {
  return Math.random().toString(36).slice(2, 10) || 'x';
}

function parseItem(raw: unknown, seen: Set<string>): RolePanelItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const label = text(o.label, LIMIT.label);
  const roleId = typeof o.roleId === 'string' && SNOWFLAKE_RE.test(o.roleId) ? o.roleId : '';
  if (!label || !roleId) return null;
  let id = typeof o.id === 'string' && ID_RE.test(o.id) ? o.id : newId();
  while (seen.has(id)) id = newId();
  seen.add(id);
  return { id, label, roleId, membersOnly: o.membersOnly === true, description: text(o.description, LIMIT.description) };
}

/** One panel from untrusted input. Null when it has no title. Items without a label or role are dropped. */
export function parsePanel(raw: unknown): RolePanel | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const title = text(o.title, LIMIT.title);
  if (!title) return null;
  const seen = new Set<string>();
  const roles = new Set<string>();
  const items: RolePanelItem[] = [];
  for (const it of Array.isArray(o.items) ? o.items : []) {
    const item = parseItem(it, seen);
    // One role once per panel: two buttons for one role would undo each other.
    if (!item || roles.has(item.roleId)) continue;
    roles.add(item.roleId);
    items.push(item);
    if (items.length >= MAX_ITEMS) break;
  }
  const body = typeof o.body === 'string' ? o.body.trim().slice(0, LIMIT.body) : '';
  return {
    id: typeof o.id === 'string' && ID_RE.test(o.id) ? o.id : newId(),
    title,
    body,
    style: o.style === 'menu' ? 'menu' : 'buttons',
    pick: o.pick === 'one' ? 'one' : 'many',
    items,
    channelId: typeof o.channelId === 'string' && SNOWFLAKE_RE.test(o.channelId) ? o.channelId : null,
    messageId: typeof o.messageId === 'string' && SNOWFLAKE_RE.test(o.messageId) ? o.messageId : null,
    postedAt: typeof o.postedAt === 'string' ? o.postedAt : null,
  };
}

export function parseRolePanels(raw: unknown): RolePanel[] {
  const v = parseJson(raw);
  if (!Array.isArray(v)) return [];
  const out: RolePanel[] = [];
  const ids = new Set<string>();
  for (const p of v) {
    const panel = parsePanel(p);
    if (!panel) continue;
    while (ids.has(panel.id)) panel.id = newId();
    ids.add(panel.id);
    out.push(panel);
    if (out.length >= MAX_PANELS) break;
  }
  return out;
}

// ---- custom_id --------------------------------------------------------------------------------------
//
// `rp:<panel>:<item>` on a button, `rp:<panel>` on the dropdown. Both ids are [a-z0-9], so ':' is safe.

export function buttonId(panelId: string, itemId: string): string {
  return `rp:${panelId}:${itemId}`;
}

export function menuId(panelId: string): string {
  return `rp:${panelId}`;
}

export function parsePanelCustomId(customId: string): { panelId: string; itemId: string | null } | null {
  const m = /^rp:([a-z0-9]{1,12})(?::([a-z0-9]{1,12}))?$/.exec(customId);
  return m ? { panelId: m[1], itemId: m[2] ?? null } : null;
}

// ---- The message ------------------------------------------------------------------------------------

const GOLD = 0xe0aa1e;

export interface PanelMessage {
  embeds: { title: string; description?: string; color: number }[];
  components: unknown[];
  allowed_mentions: { parse: never[] };
}

/** What the bot posts (or edits the post to). A panel with no items posts its text alone. */
export function panelMessage(panel: RolePanel): PanelMessage {
  const embed: PanelMessage['embeds'][number] = { title: panel.title, color: GOLD };
  const hint =
    panel.style === 'menu'
      ? panel.pick === 'one'
        ? 'Pick one from the list.'
        : 'Pick any from the list. Untick to remove.'
      : panel.pick === 'one'
        ? 'Click one. Clicking another swaps it.'
        : 'Click to add. Click again to remove.';
  embed.description = [panel.body, hint].filter(Boolean).join('\n\n');

  let components: unknown[] = [];
  if (panel.items.length > 0) {
    if (panel.style === 'menu') {
      components = [
        {
          type: 1,
          components: [
            {
              type: 3,
              custom_id: menuId(panel.id),
              placeholder: panel.pick === 'one' ? 'Choose one' : 'Choose any',
              min_values: 0,
              max_values: panel.pick === 'one' ? 1 : panel.items.length,
              options: panel.items.map((it) => ({
                label: it.label.slice(0, 100),
                value: it.id,
                ...(it.description ? { description: it.description } : {}),
              })),
            },
          ],
        },
      ];
    } else {
      for (let i = 0; i < panel.items.length; i += 5) {
        components.push({
          type: 1,
          components: panel.items.slice(i, i + 5).map((it) => ({ type: 2, style: 2, label: it.label, custom_id: buttonId(panel.id, it.id) })),
        });
      }
    }
  }
  return { embeds: [embed], components, allowed_mentions: { parse: [] } };
}

// ---- A click ----------------------------------------------------------------------------------------

export interface ClickPlan {
  add: string[];
  remove: string[];
}

/**
 * Which roles to add and remove for a click.
 *   button, many: toggle that one role.
 *   button, one:  take that role and drop the panel's others; clicking the one you hold drops it.
 *   menu:         hold exactly what was picked among the panel's roles.
 * `allowed` = item ids this person may take (members-only items are left out for a guest). A role
 * they may not take is never added, but one they already hold can always be dropped.
 */
export function planClick(
  panel: RolePanel,
  click: { itemId: string | null; values?: string[] },
  memberRoles: readonly string[],
  allowed: ReadonlySet<string>,
): ClickPlan {
  const holds = new Set(memberRoles);
  const add: string[] = [];
  const remove: string[] = [];
  if (click.itemId) {
    const item = panel.items.find((i) => i.id === click.itemId);
    if (!item) return { add, remove };
    if (holds.has(item.roleId)) {
      remove.push(item.roleId);
    } else if (allowed.has(item.id)) {
      add.push(item.roleId);
      if (panel.pick === 'one') {
        for (const other of panel.items) if (other.id !== item.id && holds.has(other.roleId)) remove.push(other.roleId);
      }
    }
    return { add, remove };
  }
  const picked = new Set((click.values ?? []).slice(0, panel.pick === 'one' ? 1 : MAX_ITEMS));
  for (const it of panel.items) {
    const want = picked.has(it.id);
    if (want && !holds.has(it.roleId) && allowed.has(it.id)) add.push(it.roleId);
    if (!want && holds.has(it.roleId)) remove.push(it.roleId);
  }
  return { add, remove };
}

/** The private reply after a click, naming roles by mention (it's ephemeral, so nobody is pinged). */
export function clickReply(
  panel: RolePanel,
  plan: ClickPlan,
  memberRoles: readonly string[],
  blocked: string[],
): string {
  const lines: string[] = [];
  const mention = (id: string) => `<@&${id}>`;
  if (plan.add.length) lines.push(`Added ${plan.add.map(mention).join(', ')}.`);
  if (plan.remove.length) lines.push(`Removed ${plan.remove.map(mention).join(', ')}.`);
  if (blocked.length) {
    lines.push(`${blocked.join(', ')} ${blocked.length === 1 ? 'is' : 'are'} for clan members. If you're in the clan, link your account on Anvil and try again.`);
  }
  const now = new Set(memberRoles);
  for (const r of plan.remove) now.delete(r);
  for (const r of plan.add) now.add(r);
  const held = panel.items.filter((i) => now.has(i.roleId)).map((i) => mention(i.roleId));
  if (!plan.add.length && !plan.remove.length && !blocked.length) lines.push('Nothing changed.');
  lines.push(held.length ? `From this panel you have: ${held.join(', ')}.` : 'You have none of this panel’s roles.');
  return lines.join('\n');
}
