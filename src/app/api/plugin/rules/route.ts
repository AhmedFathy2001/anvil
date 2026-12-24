import { jsonWithEtag } from '@/lib/httpEtag';
import { withRequestScope } from '@/lib/requestScope';
import { loadTrackedConfig } from '@/lib/pluginFacts/load';
import { buildRuleTable, huntDropRules } from '@/lib/pluginFacts/rules';
import { huntTargetsFor, rushKillRules, rushValueRules } from '@/lib/itemHuntDb';
import { pluginViewerRsn, verifyPluginTokenUser, resolvePluginClan, resolvePluginMember } from '@/lib/auth';
import { rareTableFor } from '@/lib/notifyDropItems';
import { pluginVersionHeader } from '@/lib/pluginSeen';
import { huntPopupsSupportedBy, raidFactsSupportedBy } from '@/lib/tileConditionsCheck';
import { h2hRunRulesForAccount } from '@/lib/h2h';
import { resolvePluginCharacter } from '@/lib/pluginAccount';

export const dynamic = 'force-dynamic';

// GET /api/plugin/rules — the rule table a `rules` plugin decides screenshots and instant chat lines
// by (lib/pluginFacts/rules), plus the rare-drop screenshot gate. Same auth and scope as /api/plugin/config; ETag'd, so an unchanged
// table costs a 304.
// Memo scope for this request (lib/requestScope): repeated identity/clan reads cost one query.
export const GET = withRequestScope(async function GET(request: Request) {
  const loaded = await loadTrackedConfig(request, { reuseRecent: true });
  if (!loaded.ok) return Response.json({ error: 'No config' }, { status: loaded.status });
  // `rare`: source → item ids that could clear this person's rarity floor (lib/notifyDrops) — loot
  // holding one is screenshotted and sent to /api/plugin/notify, which judges the post.
  const floor = (loaded.cfg as { me?: { floor?: number } }).me?.floor;
  // Raid rules (lib/tileConditions) only for a plugin that sends raid facts.
  const raidFacts = raidFactsSupportedBy(pluginVersionHeader(request));
  const table = buildRuleTable(loaded.cfg, { raidFacts });
  // The clan's running item hunts this character is in: their targets get the drop popup and a line
  // (lib/itemHuntDb huntTargetsFor). Only for a plugin that knows a hunt rule; an older one would
  // count it as a tile.
  if (huntPopupsSupportedBy(pluginVersionHeader(request))) {
    const hunts = huntDropRules(await huntTargetsForCaller(request).catch(() => []));
    for (const [id, rules] of Object.entries(hunts)) table.drops[id] = [...(table.drops[id] ?? []), ...rules] as typeof table.drops[string];
  }
  // The targets of the running Boss Rushes this character is in: counted quietly (no chat line), so
  // their kills come back as facts, board or no board (lib/itemHuntDb creditRushKills).
  const rush: Awaited<ReturnType<typeof rushKillRules>> = await rushRulesForCaller(request).catch(() => ({}));
  for (const [name, rules] of Object.entries(rush)) table.kills[name] = [...(table.kills[name] ?? []), ...rules];
  // Rushes that score loot: a running total that never fills at their targets, so every priced drop
  // there comes back as a value fact (lib/itemHuntDb creditRushLoot).
  const loot = await rushValueRulesForCaller(request).catch(() => []);
  if (loot.length) table.values = [...table.values, ...loot];
  // This character's running best-run head-to-heads (lib/h2h): a timed rule on each challenge's
  // virtual tile id (lib/h2hRules H2H_RUN_TILE_BASE + id, never a real tile), or a site-judged raid
  // rule, with the fight attached to every clear. Board or no board, clan or no clan.
  const runs = await h2hRunRulesForCaller(request, raidFacts).catch(() => []);
  if (runs.length) {
    table.events = [...table.events, ...runs];
    table.enc = true;
  }
  return jsonWithEtag(request, { ...table, rare: await rareTableFor(floor) });
});

async function h2hRunRulesForCaller(request: Request, raidFacts: boolean) {
  const who = await resolvePluginCharacter(request);
  return who ? h2hRunRulesForAccount(who.accountId, { raidFacts }) : [];
}

async function rushRulesForCaller(request: Request) {
  const member = await resolvePluginMember(request);
  return member ? rushKillRules(member.clanId, member.clanMemberId, Date.now(), request.headers.get('X-Account-Hash')?.trim() || null) : {};
}

async function rushValueRulesForCaller(request: Request) {
  const member = await resolvePluginMember(request);
  return member ? rushValueRules(member.clanId, member.clanMemberId, Date.now(), request.headers.get('X-Account-Hash')?.trim() || null) : [];
}

// A signed-in plugin with or without a live board (a hunt runs without one). The character is the
// one it plays as; a wrong name only costs a popup, since the drop report decides what counts.
async function huntTargetsForCaller(request: Request) {
  const user = await verifyPluginTokenUser(request);
  const clan = user ? await resolvePluginClan(request, user.userId) : null;
  return clan ? huntTargetsFor(clan.id, pluginViewerRsn(request)) : [];
}
