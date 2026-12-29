// The operator log in words: what each entry was, and the one line worth reading from it. Shared by the
// operator log (/staff/audit) and a clan's History tab (/staff/clans/[id]). Pure.

import type { PlatformAction } from '@/lib/platformView';

/** What each event actually was, in words. Unknown types fall back to their raw name. */
export const ACTION_WHAT: Record<string, string> = {
  platform_banned: 'Banned from the platform',
  platform_unbanned: 'Platform ban lifted',
  platform_role_changed: 'Platform role changed',
  platform_guide_editor_changed: 'Library guide editing changed',
  // A person's own page (/staff/people/<id>, lib/staffPeopleActions, lib/characterReports, lib/mergePeople).
  platform_signed_out: 'Signed out everywhere',
  platform_person_messaged: 'Messaged them',
  platform_character_detached: 'Character taken off them',
  platform_character_reassigned: 'Character moved to someone',
  platform_people_merged: 'Two people merged',
  renamed: 'Character renamed',
  platform_owner_appointed: 'Clan owner appointed',
  // Clan ownership transfer requests in their 3-day hold (/staff/ownership, lib/ownershipTransfers).
  platform_ownership_transfer_blocked: 'Ownership transfer blocked',
  platform_ownership_transfer_cleared: 'Ownership transfer let through',
  // Shared Discord webhooks (/staff/webhooks, lib/sharedWebhooks).
  platform_webhook_blocked: 'Shared webhook blocked',
  platform_webhook_unblocked: 'Shared webhook unblocked',
  platform_webhook_dismissed: 'Shared webhook left as it is',
  platform_clan_updated: 'Clan updated',
  // Staff changing who runs a clan, or barring someone from it (/staff/clans/<id>, lib/staffClanPeople).
  platform_clan_role_set: 'Role in a clan changed',
  platform_clan_banned: 'Banned from a clan',
  platform_clan_unbanned: 'Clan ban lifted',
  platform_clan_deleted: 'Clan deleted',
  // A person deleting their own account (lib/erasePerson). Counts only, never who.
  platform_account_deleted: 'Account deleted by its holder',
  platform_rename_auto: 'Rename auto-approved (account hash)',
  platform_act_as_granted: 'Stepped in as admin',
  platform_act_as_revoked: 'Handed back a borrowed grant',
  // Staff correcting a clan's board from /staff/boards/<id> (lib/staffBoardEdit).
  platform_board_edit: 'Changed a clan board',
  // The reports inbox (/staff/promotions, lib/platformReports). Never the reporter.
  platform_promo_report_clan_unlisted: 'Report: clan hidden from directories',
  platform_promo_report_panel_hidden: 'Report: creator panel hidden',
  platform_promo_report_page_hidden: 'Report: creator page promotions hidden',
  platform_promo_report_highlight_hidden: 'Report: highlight hidden',
  platform_promo_report_dismissed: 'Report dismissed',
  platform_promo_report_resolved: 'Report marked handled',
  platform_promo_report_note: 'Report note',
  platform_promo_highlight_shown: 'Highlight shown again',
  // Free Supporter time (lib/supporterGifts) and platform clan-boost gifts (/staff/clans/<id>).
  supporter_gift_granted: 'Supporter gift given',
  supporter_gift_ended: 'Supporter gift ended early',
  platform_boost_gifted: 'Clan boost gift set',
  // The recording module's switch and its testers (/staff/recording, lib/recordingSwitch).
  platform_recording_switch: 'Recording and live switch changed',
  // Who may create each kind of event (/staff/rollouts, lib/eventTypeRollout).
  platform_event_type_rollout: 'Event type rollout changed',
  platform_boost_gift_cleared: 'Clan boost gift cleared',
  // The unmatched Gumroad purchases inbox (/staff/subscriptions, lib/unmatchedPurchaseActions).
  platform_purchase_attached: 'Unmatched purchase attached',
  platform_purchase_dismissed: 'Unmatched purchase dismissed',
  // The clip archive server (/staff/discord, lib/clipArchive).
  platform_clip_archive_set: 'Clip archive server set',
  platform_clip_archive_webhooks: 'Clip archive webhooks made',
  // Not platform_*, so only on a clan's own History tab (platformActions `clanHistory`).
  staff_message_owner: 'Messaged the owner',
  owner_trial_granted: 'Trial started',
  owner_trial_revoked: 'Trial ended early',
  owner_trial_extended: 'Trial extended',
};

/** The ones that change who can sign in, or cannot be undone. Worth spotting in a long list. */
export const SEVERE_ACTIONS = new Set(['platform_banned', 'platform_role_changed', 'platform_clan_deleted']);

/** The hosts columns a staff edit can change, as an operator would say them. */
const FIELD: Record<string, string> = { status: 'status', plan: 'plan', name: 'name', slug: 'address', memberCap: 'member cap', platformHidden: 'hidden from public' };
const shown = (v: unknown) => (v == null ? 'none' : v === true ? 'yes' : v === false ? 'no' : String(v));
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

/**
 * The one line worth reading out of the before/after JSON.
 *
 * Deliberately narrow. Dumping the payload would make the page unreadable, and the fields that
 * matter differ per event — a role change is a transition, a ban is a reason.
 */
export function describeAction(a: Pick<PlatformAction, 'eventType' | 'before' | 'after' | 'notes'>): string | null {
  const after = parse(a.after);
  const before = parse(a.before);

  switch (a.eventType) {
    case 'platform_role_changed':
      return `${String(before?.platformRole ?? 'none')} → ${String(after?.platformRole ?? '?')}`;
    case 'platform_banned':
    case 'platform_unbanned':
      return after?.reason ? `“${String(after.reason)}”` : null;
    case 'platform_guide_editor_changed':
      return after?.platformGuideEditor ? 'can edit the guide library' : 'can no longer edit the guide library';
    case 'platform_people_merged':
      return `${String(before?.displayName ?? `person #${String(before?.playerId ?? '?')}`)} into ${String(after?.displayName ?? `person #${String(after?.playerId ?? '?')}`)}`;
    case 'renamed':
      return `${String(before?.rsn ?? '?')} to ${String(after?.rsn ?? '?')}`;
    case 'platform_owner_appointed':
      return after?.to ? `to ${String(after.to)}` : null;
    case 'supporter_gift_granted': {
      const tier = typeof after?.tier === 'string' ? after.tier : '?';
      const parts = [`${tier} to login #${String(after?.userId ?? '?')}`, `${String(after?.days ?? '?')} days`];
      if (after?.boostSlots) parts.push('with boost slots');
      if (after?.note) parts.push(`“${String(after.note)}”`);
      return parts.join(', ');
    }
    case 'supporter_gift_ended':
      return `${String(after?.tier ?? '?')} gift #${String(after?.giftId ?? '?')} of login #${String(after?.userId ?? '?')}`;
    case 'platform_boost_gifted':
      return `to Level ${String(after?.level ?? '?')}${after?.expiresAt ? ` until ${String(after.expiresAt).slice(0, 10)}` : ', indefinitely'}`;
    case 'platform_purchase_attached':
    case 'platform_purchase_dismissed': {
      const parts = [`#${String(after?.unmatchedId ?? '?')}`, String(after?.product ?? 'unknown product')];
      if (after?.tier) parts.push(String(after.tier));
      if (after?.plan) parts.push(`as ${String(after.plan)}`);
      if (after?.held) parts.push(String(after.held));
      if (after?.userId) parts.push(`to login #${String(after.userId)}`);
      if (after?.replaced) parts.push('replaced the previous membership');
      if (after?.note) parts.push(`“${String(after.note)}”`);
      return parts.join(', ');
    }
    case 'platform_clan_updated': {
      const changes = Object.keys(after ?? {})
        .filter((k) => k in FIELD && !same(before?.[k], after?.[k]))
        .map((k) => `${FIELD[k]}: ${shown(before?.[k])} to ${shown(after?.[k])}`);
      const reason = typeof after?.reason === 'string' ? `“${after.reason}”` : null;
      return [...changes, reason].filter(Boolean).join(', ') || null;
    }
    case 'platform_act_as_granted':
      return after?.reason ? `“${String(after.reason)}”` : a.notes;
    case 'owner_trial_granted':
    case 'owner_trial_extended':
      return [after?.tier ?? (after?.level ? `boost level ${String(after.level)}` : null), after?.days ? `${String(after.days)} days` : null, after?.endsAt ? `until ${String(after.endsAt).slice(0, 10)}` : null, after?.note ? `“${String(after.note)}”` : null].filter(Boolean).map(String).join(', ');
    case 'owner_trial_revoked':
      return after?.tier ? String(after.tier) : null;
    default:
      return a.notes;
  }
}

function parse(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
