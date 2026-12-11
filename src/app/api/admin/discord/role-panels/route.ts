import { NextResponse } from 'next/server';

import { verifyAdmin } from '@/lib/auth';
import { requireClan } from '@/lib/clanContext';
import { listBotChannels } from '@/lib/discord-broadcast';
import { anvilManagedRoleIds, fetchGuildRoles } from '@/lib/discord-roles';
import { isSafeAutomatedRole } from '@/lib/discordRoleSafety';
import { MAX_PANELS, parsePanel } from '@/lib/rolePanels';
import { loadPanels, panelRoleProblem, publishPanel, savePanels, unpublishPanel } from '@/lib/rolePanelsDb';

/**
 * Role panels (lib/rolePanels): posts with buttons that let members pick their own roles.
 *   GET            the panels, the channels the bot can post in, and the roles a panel may use
 *   PUT  {panel}   create or update one (matched by id). A posted panel is edited in place.
 *   POST {id, channelId}  post it, or move it to another channel
 *   DELETE ?id=    remove it, and its message from Discord
 * Admins only.
 */

async function view(clanId: number) {
  const [panels, channels, guildRoles] = await Promise.all([
    loadPanels(clanId),
    listBotChannels(clanId).catch(() => ({ enabled: false, channels: [] })),
    fetchGuildRoles(clanId).catch(() => []),
  ]);
  const managed = (await anvilManagedRoleIds(clanId, guildRoles).catch(() => null)) ?? new Set<string>();
  return {
    panels,
    botReady: channels.enabled,
    channels: channels.channels,
    // Roles a member may take from a panel: safe to automate and not handed out by role sync.
    roles: guildRoles
      .filter((r) => r.name !== '@everyone' && isSafeAutomatedRole(r, '') && !managed.has(r.id))
      .sort((a, b) => b.position - a.position)
      .map((r) => ({ id: r.id, name: r.name, color: r.color ?? 0 })),
  };
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  return NextResponse.json(await view(clan.id));
}

export async function PUT(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const body = (await request.json().catch(() => ({}))) as { panel?: unknown };
  const incoming = parsePanel(body.panel);
  if (!incoming) return NextResponse.json({ error: 'Give the panel a title.' }, { status: 400 });

  const panels = await loadPanels(clan.id);
  const at = panels.findIndex((p) => p.id === incoming.id);
  if (at < 0 && panels.length >= MAX_PANELS) {
    return NextResponse.json({ error: `At most ${MAX_PANELS} panels.` }, { status: 400 });
  }
  // Where it's posted is the server's record, never the client's.
  const prev = at >= 0 ? panels[at] : null;
  let panel = { ...incoming, channelId: prev?.channelId ?? null, messageId: prev?.messageId ?? null, postedAt: prev?.postedAt ?? null };

  const problem = await panelRoleProblem(clan.id, [panel]);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  // A posted panel is edited in place, so the post always matches what's saved.
  let warning: string | undefined;
  if (panel.channelId && panel.messageId && panel.items.length > 0) {
    const res = await publishPanel(clan.id, panel, panel.channelId);
    if (res.ok) panel = res.panel;
    else warning = `Saved, but the post in Discord wasn't updated: ${res.reason}`;
  }
  const next = at >= 0 ? panels.map((p, i) => (i === at ? panel : p)) : [...panels, panel];
  await savePanels(clan.id, next);
  return NextResponse.json({ ...(await view(clan.id)), savedId: panel.id, warning });
}

export async function POST(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const body = (await request.json().catch(() => ({}))) as { id?: unknown; channelId?: unknown };
  const panels = await loadPanels(clan.id);
  const panel = panels.find((p) => p.id === body.id);
  if (!panel) return NextResponse.json({ error: 'Save the panel first.' }, { status: 404 });
  const channelId = typeof body.channelId === 'string' ? body.channelId : '';
  if (!/^\d{5,25}$/.test(channelId)) return NextResponse.json({ error: 'Pick a channel.' }, { status: 400 });

  const problem = await panelRoleProblem(clan.id, [panel]);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const res = await publishPanel(clan.id, panel, channelId);
  if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 400 });
  // Read again: another admin may have saved meanwhile. Only this panel's post fields change.
  const fresh = await loadPanels(clan.id);
  await savePanels(
    clan.id,
    fresh.map((p) => (p.id === panel.id ? { ...p, channelId: res.panel.channelId, messageId: res.panel.messageId, postedAt: res.panel.postedAt } : p)),
  );
  return NextResponse.json(await view(clan.id));
}

export async function DELETE(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClan();
  const id = new URL(request.url).searchParams.get('id');
  const panels = await loadPanels(clan.id);
  const panel = panels.find((p) => p.id === id);
  if (!panel) return NextResponse.json(await view(clan.id));
  await unpublishPanel(clan.id, panel);
  await savePanels(clan.id, panels.filter((p) => p.id !== id));
  return NextResponse.json(await view(clan.id));
}
